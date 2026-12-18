package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// xmlItem covers RSS 2.0 <item>, RSS 1.0 (RDF) <item> and Atom <entry>.
// encoding/xml matches on local names, so dc:date, content:encoded etc. land here too.
type xmlItem struct {
	Title       string    `xml:"title"`
	Links       []xmlLink `xml:"link"`
	GUID        string    `xml:"guid"`
	ID          string    `xml:"id"`
	PubDate     string    `xml:"pubDate"`
	Published   string    `xml:"published"`
	Updated     string    `xml:"updated"`
	Date        string    `xml:"date"`
	Description string    `xml:"description"`
	Summary     string    `xml:"summary"`
	Source      string    `xml:"source"`
	Encoded     string    `xml:"encoded"`  // content:encoded (full HTML), only read for its first <img>
	Categories  []string  `xml:"category"` // RSS <category> text (Atom's term attribute isn't read)
	// Media hints: RSS <enclosure>, Media RSS <media:content> (bare or inside <media:group>).
	// Atom <content> and content:encoded also land in Media, harmlessly: their type is html/text.
	Enclosures []xmlMedia `xml:"enclosure"`
	Media      []xmlMedia `xml:"content"`
	MediaGroup []xmlMedia `xml:"group>content"`
	// Pictures: Media RSS <media:thumbnail> (bare or inside <media:group>).
	Thumbs      []xmlMedia `xml:"thumbnail"`
	GroupThumbs []xmlMedia `xml:"group>thumbnail"`
}

type xmlLink struct {
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
	Type string `xml:"type,attr"`
	Text string `xml:",chardata"`
}

type xmlMedia struct {
	Type   string `xml:"type,attr"`
	Medium string `xml:"medium,attr"`
	URL    string `xml:"url,attr"`
}

var (
	imgSrcRE   = regexp.MustCompile(`(?i)<img[^>]+src\s*=\s*["']([^"']+)["']`)
	imgExtRE   = regexp.MustCompile(`(?i)\.(jpe?g|png|webp|gif|avif)(\?|$)`)
	pixelURLRE = regexp.MustCompile(`(?i)(pixel|spacer|blank|1x1|tracking|feedburner|gravatar|/ads?/|doubleclick|share|icon|logo)`)
)

// imageHint returns a picture for the item, if its feed gives one: a thumbnail, an image enclosure or
// media:content, else the first <img> in its description. Only https addresses (the page is https).
func imageHint(it xmlItem) string {
	ok := func(u string) string {
		u = strings.TrimSpace(strings.ReplaceAll(u, "&amp;", "&"))
		if strings.HasPrefix(u, "//") {
			u = "https:" + u
		}
		if !strings.HasPrefix(u, "https://") || len(u) > 600 || pixelURLRE.MatchString(u) {
			return ""
		}
		return webLink(u)
	}
	for _, list := range [][]xmlMedia{it.Thumbs, it.GroupThumbs} {
		for _, m := range list {
			if u := ok(m.URL); u != "" {
				return u
			}
		}
	}
	for _, list := range [][]xmlMedia{it.Enclosures, it.Media, it.MediaGroup} {
		for _, m := range list {
			if m.Medium == "image" || strings.HasPrefix(m.Type, "image/") || (m.Medium == "" && m.Type == "" && imgExtRE.MatchString(m.URL)) {
				if u := ok(m.URL); u != "" {
					return u
				}
			}
		}
	}
	for _, l := range it.Links {
		if l.Rel == "enclosure" && strings.HasPrefix(l.Type, "image/") {
			if u := ok(l.Href); u != "" {
				return u
			}
		}
	}
	for _, html := range []string{it.Description, it.Summary, it.Encoded} {
		if m := imgSrcRE.FindStringSubmatch(html); m != nil {
			if u := ok(m[1]); u != "" {
				return u
			}
		}
	}
	return ""
}

// mediaHint returns "video" or "audio" if the item carries such a file.
func mediaHint(it xmlItem) string {
	found := ""
	note := func(m string) {
		if m == "video" || (m == "audio" && found == "") {
			found = m
		}
	}
	for _, list := range [][]xmlMedia{it.Enclosures, it.Media, it.MediaGroup} {
		for _, m := range list {
			note(mediaFromType(m.Medium))
			note(mediaFromType(m.Type))
		}
	}
	for _, l := range it.Links {
		if l.Rel == "enclosure" {
			note(mediaFromType(l.Type))
		}
	}
	return found
}

func parseFeed(body []byte) ([]entry, error) {
	dec := xml.NewDecoder(bytes.NewReader(body))
	dec.Strict = false
	dec.Entity = xml.HTMLEntity
	dec.CharsetReader = func(charset string, r io.Reader) (io.Reader, error) {
		switch strings.ToLower(charset) {
		case "utf-8", "utf8", "us-ascii", "ascii":
			return r, nil
		default: // iso-8859-1 / windows-1252: map bytes to runes
			b, err := io.ReadAll(r)
			if err != nil {
				return nil, err
			}
			var sb strings.Builder
			for _, c := range b {
				sb.WriteRune(rune(c))
			}
			return strings.NewReader(sb.String()), nil
		}
	}
	var entries []entry
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if len(entries) > 0 {
				break // keep what parsed before the broken markup
			}
			return nil, fmt.Errorf("bad xml: %v", shortErr(err))
		}
		se, ok := tok.(xml.StartElement)
		if !ok || (se.Name.Local != "item" && se.Name.Local != "entry") {
			continue
		}
		var it xmlItem
		if err := dec.DecodeElement(&it, &se); err != nil {
			continue
		}
		e := entry{
			title:   cleanText(it.Title),
			url:     pickLink(it),
			summary: truncate(cleanText(firstNonEmpty(it.Description, it.Summary)), 280),
			outlet:  cleanText(it.Source),
			media:   mediaHint(it),
			image:   imageHint(it),
			cats:    it.Categories,
			t:       parseDate(firstNonEmpty(it.PubDate, it.Published, it.Date, it.Updated)),
		}
		if e.title == "" && e.summary != "" { // title-less feeds (e.g. microblogs)
			e.title, e.summary = splitPost(e.summary)
		}
		entries = append(entries, e)
	}
	if len(entries) == 0 {
		return nil, errors.New("no items in feed")
	}
	return entries, nil
}

// A link from a feed is only used when it is a real http(s) web address: feeds are outside data,
// and anything else (javascript:, data:, a bare word) must never reach an href on the site.
func webLink(s string) string {
	s = strings.TrimSpace(s)
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return s
}

func pickLink(r xmlItem) string {
	var fallback string
	for _, l := range r.Links {
		if h := webLink(l.Href); h != "" && (l.Rel == "" || l.Rel == "alternate") {
			return h
		}
		if t := webLink(l.Text); t != "" && fallback == "" {
			fallback = t
		}
	}
	if fallback != "" {
		return fallback
	}
	if g := webLink(r.GUID); g != "" {
		return g
	}
	if id := webLink(r.ID); id != "" {
		return id
	}
	return ""
}

var dateLayouts = []string{
	time.RFC1123Z, time.RFC1123, time.RFC3339, time.RFC3339Nano,
	"Mon, 2 Jan 2006 15:04:05 -0700", "Mon, 2 Jan 2006 15:04:05 MST",
	"Mon, 02 Jan 2006 15:04:05 Z", "Mon, 2 Jan 2006 15:04 -0700", "Mon, 2 Jan 2006 15:04 MST",
	"2 Jan 2006 15:04:05 -0700", "02 Jan 2006 15:04:05 MST",
	"Mon, 02 Jan 06 15:04:05 -0700", "Mon,  2 Jan 2006 15:04:05 -0700",
	"2006-01-02T15:04:05Z0700", "2006-01-02T15:04:05", "2006-01-02 15:04:05 -0700",
	"2006-01-02 15:04:05", "January 2, 2006 15:04 MST", "01/02/2006 - 15:04", "2006-01-02",
}

func parseDate(s string) time.Time {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}
	}
	for _, l := range dateLayouts {
		if t, err := time.Parse(l, s); err == nil {
			return t
		}
	}
	return time.Time{}
}
