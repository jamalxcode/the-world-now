// Command fetcher downloads the public feeds listed in sources.json (RSS/Atom,
// public Telegram channels and public Bluesky accounts) and writes a single
// feed.json for the static site to read. It uses only the Go standard library,
// so the GitHub Action needs nothing but a Go toolchain.
package main

import (
	"crypto/sha1"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const userAgent = "Mozilla/5.0 (compatible; TheWorldNow/2.0; +https://news.sala.company)"

type Source struct {
	Name       string `json:"name"`
	Type       string `json:"type,omitempty"` // "" (RSS/Atom), "telegram", "bluesky" or "youtube"
	URL        string `json:"url,omitempty"`
	Channel    string `json:"channel,omitempty"` // telegram: public channel name; youtube: channel ID (UC…)
	Handle     string `json:"handle,omitempty"`  // bluesky: account handle
	Category   string `json:"category"`
	Aggregator bool   `json:"aggregator,omitempty"` // items name their own outlet in <source>
	// Country (ISO code) the outlet is based in: used for headlines that name no place ("Ministry
	// announces new traffic rules" from Times Kuwait is Kuwaiti news).
	Country string `json:"country,omitempty"`
	// About (ISO code): the feed is about this country (a Google News country search), so every item gets it.
	About string `json:"about,omitempty"`
	// EveryMinutes > 0 fetches the source at most that often; between fetches its items come from
	// carry-forward. Used to stay gentle with Google News.
	EveryMinutes int `json:"every_minutes,omitempty"`
	// Strict: a news site that also runs paid posts (BNO News): its how-to and advice headlines are dropped
	// ("What Oilfield Workers Need to Know About…", "A Plain Guide to…"), here and when carried forward.
	Strict bool `json:"strict,omitempty"`
}

type Config struct {
	MaxAgeHours    int      `json:"max_age_hours"`
	MaxItems       int      `json:"max_items"`
	PerSourceLimit int      `json:"per_source_limit"`
	MinOKSources   int      `json:"min_ok_sources"`
	Exclude        []string `json:"exclude_title_patterns"`
	// Outlets never shown (content mills, press-release wires, air-quality pages), matched on the name an
	// aggregator gives them, case-insensitively. Headlines with fewer words than MinTitleWords are dropped
	// too ("Morning recap").
	BlockedOutlets []string `json:"blocked_outlets"`
	MinTitleWords  int      `json:"min_title_words"`
	// Well-known outlets that reach us through aggregators (Google News): they count as established for
	// Breaking, like our own sources. Published in the feed as "known" so the page uses the same list.
	KnownOutlets []string `json:"known_outlets"`
	// OutletAliases: other names an outlet goes by ("The New York Times", "AP News"), mapped to the one used
	// here, so it counts once for Breaking and Top, and 👍 / 👎 and the source filter catch all of it.
	OutletAliases map[string]string `json:"outlet_aliases"`
	// OutletMinWords: outlets whose shorter "headlines" are topic pages, not articles ("The far right" from the
	// Guardian through Google News).
	OutletMinWords map[string]int `json:"outlet_min_words"`
	Sources        []Source       `json:"sources"`
}

// Set once in main from the config; used while fetching and carrying forward.
var (
	blockedOutlets = map[string]bool{}
	minTitleWords  int
	outletAliases  = map[string]string{}
	outletMinWords = map[string]int{}
)

// Topic pages that Google News lists as if they were articles: "Gaza + Palestine", "Russia + Russia".
var tagPageRE = regexp.MustCompile(`^[^|:?!.]{1,40}( \+ [^|:?!.]{1,40})+$`)

// canonOutlet gives an outlet's one name (outlet_aliases in sources.json).
func canonOutlet(name string) string {
	if c, ok := outletAliases[name]; ok {
		return c
	}
	return name
}

// Paid posts that sites label in their own feed categories.
var sponsoredCatRE = regexp.MustCompile(`(?i)\b(sponsored|sponsor content|partner(ed)? content|paid (post|content|partnership)|advertorial|promoted|brand(ed)? content|brandvoice|press releases?)\b`)

// Advice and how-to headlines: never news from a strict source.
var adviceRE = regexp.MustCompile(`(?i)(^(how to|how do (i|you)|why you should|ways to)\b|^what (you|\w+( \w+)?) (need|should|must) to know|\bthings (you need )?to know\b|\b(a|the|your) (complete |quick |plain |practical |simple |beginner'?s? |ultimate )?guide to\b|\bplain guide\b|\bwithout the nagging\b|\bwhat actually\b|\btips (for|to|on)\b|\b(top|best) \d+\b|\bstep[- ]by[- ]step\b|\bexplained simply\b)`)

var strictSources = map[string]bool{}

func paidPost(source, title string, cats []string) bool {
	for _, c := range cats {
		if sponsoredCatRE.MatchString(c) {
			return true
		}
	}
	return strictSources[source] && adviceRE.MatchString(title)
}

func junk(source, title string) bool {
	words := len(strings.Fields(title))
	return blockedOutlets[strings.ToLower(strings.TrimSpace(source))] || (minTitleWords > 0 && words < minTitleWords) ||
		words < outletMinWords[source] || tagPageRE.MatchString(title)
}

type Item struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	URL       string `json:"url"`
	Source    string `json:"source"`
	Category  string `json:"category"`
	Published string `json:"published"`
	Summary   string `json:"summary,omitempty"`
	Social    bool   `json:"social,omitempty"`
	Media     string `json:"media,omitempty"` // "video" or "audio"
	// Geo: countries the headline is about (ISO codes), from place names in it, else the outlet's country.
	Geo []string `json:"geo,omitempty"`
	// Via: the wire service the story came from ("DUBAI (Reuters) - …"), when not the outlet itself.
	Via string `json:"via,omitempty"`
	// Also: outlets that ran a near-identical copy (folded into this, the earliest).
	Also []string `json:"also,omitempty"`
	// Image: a picture the feed gives for the story (https only), shown as a thumbnail on big stories.
	Image string `json:"image,omitempty"`

	t time.Time
}

// entry is a parsed item before filtering, whatever the source type.
type entry struct {
	id, title, url, summary, outlet string
	media                           string   // hint from the source's markup: "video", "audio" or ""
	cats                            []string // the feed's own <category> tags
	image                           string   // picture from the feed (https), or ""
	t                               time.Time
}

type SourceStatus struct {
	Name     string `json:"name"`
	Category string `json:"category"`
	Type     string `json:"type,omitempty"`
	OK       bool   `json:"ok"`
	Count    int    `json:"count"`
	Error    string `json:"error,omitempty"`
	MS       int64  `json:"ms"`
	// Key identifies the source across builds; LastTry is the last fetch attempt; FailingSince is set
	// while it keeps failing; Parked means it has failed for over a day and is only retried every 6 hours.
	Key          string `json:"key,omitempty"`
	LastTry      string `json:"last_try,omitempty"`
	FailingSince string `json:"failing_since,omitempty"`
	Parked       bool   `json:"parked,omitempty"`
}

type Output struct {
	GeneratedAt string         `json:"generated_at"`
	SourcesOK   int            `json:"sources_ok"`
	SourcesAll  int            `json:"sources_total"`
	Sources     []SourceStatus `json:"sources"`
	Known       []string       `json:"known,omitempty"`
	Items       []Item         `json:"items"`
}

func main() {
	srcPath := flag.String("sources", "sources.json", "sources config")
	outPath := flag.String("out", "feed.json", "output file")
	carryURL := flag.String("carry", "", "URL of the previously published feed.json; its headlines under max_age_hours are kept")
	out24 := flag.String("out24", "", "also write only the last 24 hours here (what the page loads first)")
	outNew := flag.String("outnew", "", "also write only the last -newmin minutes here (the page's quick refresh)")
	newMin := flag.Int("newmin", 75, "minutes of headlines in -outnew")
	outStart := flag.String("outstart", "", "also write only the last -starthours hours here (what the page shows first)")
	startHours := flag.Int("starthours", 6, "hours of headlines in -outstart")
	breakingOut := flag.String("breaking", "", "also write the stories breaking now here (for the app's background alerts)")
	breakingPrev := flag.String("breakingprev", "", "URL of the previously published breaking.json: stories it already alerted aren't alerted again")
	marketsOut := flag.String("markets", "", "only write market prices (for business headlines) to this file, then exit")
	flag.Parse()
	if *marketsOut != "" {
		if err := writeMarkets(*marketsOut); err != nil {
			log.Fatal(err)
		}
		return
	}

	raw, err := os.ReadFile(*srcPath)
	if err != nil {
		log.Fatal(err)
	}
	var cfg Config
	if err := json.Unmarshal(raw, &cfg); err != nil {
		log.Fatalf("parse %s: %v", *srcPath, err)
	}
	if cfg.MaxAgeHours == 0 {
		cfg.MaxAgeHours = 48
	}
	if cfg.MaxItems == 0 {
		cfg.MaxItems = 700
	}
	if cfg.PerSourceLimit == 0 {
		cfg.PerSourceLimit = 40
	}
	var exclude []*regexp.Regexp
	for _, p := range cfg.Exclude {
		exclude = append(exclude, regexp.MustCompile(p))
	}
	for _, o := range cfg.BlockedOutlets {
		blockedOutlets[strings.ToLower(o)] = true
	}
	minTitleWords = cfg.MinTitleWords
	for k, v := range cfg.OutletAliases {
		outletAliases[k] = v
	}
	for k, v := range cfg.OutletMinWords {
		outletMinWords[k] = v
	}
	for _, src := range cfg.Sources {
		if src.Strict {
			strictSources[src.Name] = true
		}
	}

	now := time.Now().UTC()
	cutoff := now.Add(-time.Duration(cfg.MaxAgeHours) * time.Hour)
	// Force HTTP/1.1: a few CDNs reset Go's HTTP/2 streams.
	client := &http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{
		Proxy:        http.ProxyFromEnvironment,
		TLSNextProto: map[string]func(string, *tls.Conn) http.RoundTripper{},
	}}

	// The previous build (if -carry is given) supplies both its headlines and each source's history.
	var prev *Output
	prevStatus := map[string]SourceStatus{}
	if *carryURL != "" {
		if p, err := loadPrevious(client, *carryURL); err != nil {
			log.Printf("previous build unavailable: %v", err)
		} else {
			prev = p
			for _, st := range p.Sources {
				if st.Key != "" {
					prevStatus[st.Key] = st
				}
			}
		}
	}

	statuses := make([]SourceStatus, len(cfg.Sources))
	results := make([][]Item, len(cfg.Sources))
	sem := make(chan struct{}, 12)
	var wg sync.WaitGroup
	for i, src := range cfg.Sources {
		key := sourceKey(src)
		ps, hadPrev := prevStatus[key]
		fetch, parked := due(src, ps, hadPrev, now)
		if !fetch {
			// Not due yet (or parked between retries): keep its last status; its headlines are carried forward.
			ps.Name, ps.Category, ps.Type, ps.Key, ps.Parked = src.Name, src.Category, src.Type, key, parked
			statuses[i] = ps
			continue
		}
		wg.Add(1)
		go func(i int, src Source) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			start := time.Now()
			items, err := fetchSource(client, src, cutoff, now, cfg.PerSourceLimit, exclude)
			st := SourceStatus{Name: src.Name, Category: src.Category, Type: src.Type, MS: time.Since(start).Milliseconds(),
				Key: key, LastTry: now.Format(time.RFC3339)}
			if err != nil {
				st.Error = err.Error()
				st.FailingSince = firstNonEmpty(ps.FailingSince, now.Format(time.RFC3339))
				failing, _ := time.Parse(time.RFC3339, st.FailingSince)
				st.Parked = now.Sub(failing) > parkAfter
			} else {
				// Reachable and parseable counts as OK even if nothing is new.
				st.OK, st.Count = true, len(items)
				if len(items) == 0 {
					st.Error = "quiet: nothing in the last " + fmt.Sprint(cfg.MaxAgeHours) + "h"
				}
			}
			statuses[i], results[i] = st, items
		}(i, src)
	}
	wg.Wait()

	// Merge, dropping duplicates by URL and by normalised title.
	var all []Item
	seenURL, seenTitle := map[string]bool{}, map[string]bool{}
	ok := 0
	for i, items := range results {
		if statuses[i].OK {
			ok++
		}
		for _, it := range items {
			u, t := normURL(it.URL), normTitle(it.Title)
			if seenURL[u] || seenTitle[t] {
				continue
			}
			seenURL[u], seenTitle[t] = true, true
			all = append(all, it)
		}
	}
	// Most feeds list only their latest ~15 stories, so a story drops out long before it is 48 hours old.
	// Keep what the previous build already had, so the whole max_age_hours window stays filled.
	if prev != nil {
		carried := carryForward(prev, cutoff, exclude, seenURL, seenTitle)
		log.Printf("carried %d items from the previous build", len(carried))
		all = append(all, carried...)
	}
	sort.SliceStable(all, func(a, b int) bool { return all[a].t.After(all[b].t) })

	// Countries for items that have none yet (carried from builds before geo tagging existed),
	// then fold syndicated copies into the earliest.
	homeOf := map[string]string{}
	for _, src := range cfg.Sources {
		if src.Country != "" && !src.Aggregator {
			homeOf[src.Name] = src.Country
		}
	}
	for i := range all {
		if all[i].Geo == nil {
			all[i].Geo = detectGeo(all[i].Title)
			if len(all[i].Geo) == 0 && homeOf[all[i].Source] != "" {
				all[i].Geo = []string{homeOf[all[i].Source]}
			}
		}
	}
	before := len(all)
	all = foldSyndicated(all)
	log.Printf("folded %d syndicated copies", before-len(all))
	if len(all) > cfg.MaxItems {
		all = all[:cfg.MaxItems]
	}

	for _, st := range statuses {
		mark := "ok  "
		if !st.OK {
			mark = "FAIL"
		}
		log.Printf("%s %-24s %3d items %5dms %s", mark, st.Name, st.Count, st.MS, st.Error)
	}
	log.Printf("%d/%d sources ok, %d items", ok, len(cfg.Sources), len(all))

	// Refuse to publish a near-empty feed: the job fails loudly and the last
	// good deployment stays live instead of the site silently going blank.
	if ok < cfg.MinOKSources {
		log.Fatalf("only %d sources ok (min %d) — not writing %s", ok, cfg.MinOKSources, *outPath)
	}

	out := Output{
		GeneratedAt: now.Format(time.RFC3339),
		SourcesOK:   ok,
		SourcesAll:  len(cfg.Sources),
		Sources:     statuses,
		Known:       cfg.KnownOutlets,
		Items:       all,
	}
	writeJSON(*outPath, out)
	// Smaller copies for the page: the last 24 hours (loaded first) and the last ~hour (quick refresh).
	// feed.json itself keeps the whole window for other readers (the Meridian map).
	if *out24 != "" {
		writeJSON(*out24, since(out, now.Add(-24*time.Hour)))
	}
	if *outStart != "" {
		writeJSON(*outStart, since(out, now.Add(-time.Duration(*startHours)*time.Hour)))
	}
	if *outNew != "" {
		writeJSON(*outNew, since(out, now.Add(-time.Duration(*newMin)*time.Minute)))
	}
	if *breakingOut != "" {
		established := map[string]bool{}
		for _, src := range cfg.Sources {
			if src.Type != "telegram" && src.Type != "bluesky" && !src.Aggregator {
				established[src.Name] = true
			}
		}
		for _, n := range cfg.KnownOutlets {
			established[n] = true
		}
		var prevBreaking *BreakingOut
		if *breakingPrev != "" {
			if body, err := get(client, *breakingPrev+"?t="+fmt.Sprint(now.Unix()), "application/json"); err != nil {
				log.Printf("previous breaking.json unavailable: %v", err)
			} else if err := json.Unmarshal(body, &prevBreaking); err != nil {
				log.Printf("previous breaking.json unreadable: %v", err)
				prevBreaking = nil
			}
		}
		writeJSON(*breakingOut, breakingNow(all, established, prevBreaking, *breakingPrev != "", now))
	}
}

func since(o Output, t time.Time) Output {
	var items []Item
	for _, it := range o.Items {
		if !it.t.Before(t) {
			items = append(items, it)
		}
	}
	o.Items = items
	return o
}

func writeJSON(path string, v any) {
	buf, err := json.Marshal(v)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(path, buf, 0o644); err != nil {
		log.Fatal(err)
	}
}

// carryForward returns the previous build's items that are still inside the age window, pass the exclude
// patterns, and aren't already in this build (by URL or title). It marks what it returns in seenURL/seenTitle.
// Items of a source removed from sources.json age out within max_age_hours.
func carryForward(prev *Output, cutoff time.Time, exclude []*regexp.Regexp, seenURL, seenTitle map[string]bool) []Item {
	var out []Item
	for _, it := range prev.Items {
		t, err := time.Parse(time.RFC3339, it.Published)
		if err != nil || t.Before(cutoff) {
			continue
		}
		skip := junk(it.Source, it.Title) || paidPost(it.Source, it.Title, nil) // a newly blocked outlet or pattern also clears what was carried
		for _, re := range exclude {
			if re.MatchString(it.Title) {
				skip = true
				break
			}
		}
		u, n := normURL(it.URL), normTitle(it.Title)
		if skip || seenURL[u] || seenTitle[n] {
			continue
		}
		seenURL[u], seenTitle[n] = true, true
		it.t = t
		if c := cleanOutlet(it.Source); c != "" { // names carried from builds before cleanOutlet
			it.Source = c
		}
		it.Source = canonOutlet(it.Source)
		if it.Social && utf8.RuneCountInString(it.Title) > maxPostTitle { // posts carried from before the length limit
			var rest string
			it.Title, rest = cutTitle(it.Title, "")
			it.Summary = truncate(strings.TrimSpace(rest+" "+it.Summary), 280)
		}
		if strings.HasPrefix(strings.ToLower(it.Summary), strings.ToLower(it.Title)) {
			it.Summary = ""
		}
		out = append(out, it)
	}
	return out
}

// loadPrevious reads the previously published build (feed.json), cache-busted.
func loadPrevious(client *http.Client, feedURL string) (*Output, error) {
	sep := "?"
	if strings.Contains(feedURL, "?") {
		sep = "&"
	}
	body, err := get(client, feedURL+sep+"carry="+fmt.Sprint(time.Now().Unix()), "application/json")
	if err != nil {
		return nil, err
	}
	var prev Output
	if err := json.Unmarshal(body, &prev); err != nil {
		return nil, fmt.Errorf("parse previous feed: %w", err)
	}
	return &prev, nil
}

func fetchSource(client *http.Client, src Source, cutoff, now time.Time, limit int, exclude []*regexp.Regexp) ([]Item, error) {
	var (
		entries []entry
		err     error
		social  bool
	)
	switch src.Type {
	case "telegram":
		social = true
		var body []byte
		if body, err = get(client, "https://t.me/s/"+src.Channel, "text/html"); err == nil {
			entries, err = parseTelegram(body)
		}
	case "bluesky":
		social = true
		var body []byte
		u := "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=40&actor=" + url.QueryEscape(src.Handle)
		if body, err = get(client, u, "application/json"); err == nil {
			entries, err = parseBluesky(body, src.Handle)
		}
	case "youtube":
		// YouTube has no search feed, but every channel has a public Atom feed of its latest ~15 videos.
		var body []byte
		if body, err = get(client, "https://www.youtube.com/feeds/videos.xml?channel_id="+url.QueryEscape(src.Channel), "application/atom+xml"); err == nil {
			entries, err = parseFeed(body)
		}
		for i := range entries {
			entries[i].media = "video"
			if m := ytIDRE.FindStringSubmatch(entries[i].url); m != nil {
				entries[i].id = "yt-" + m[1]
			}
		}
		if limit > 10 { // news channels post all day; keep them from crowding out text reports
			limit = 10
		}
	default:
		var body []byte
		if body, err = get(client, src.URL, "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8"); err == nil {
			entries, err = parseFeed(body)
		}
	}
	if err != nil {
		return nil, err
	}
	if social && limit > 15 { // chatty channels would otherwise flood the feed
		limit = 15
	}

	var items []Item
	undated := 0
	for _, e := range entries {
		if e.t.IsZero() {
			undated++
			continue
		}
		if e.title == "" || e.url == "" || matchesAny(exclude, e.title) || e.t.Before(cutoff) {
			continue
		}
		if social && len(strings.Fields(e.title)) < 4 { // "Good morning", "Thread:", …
			continue
		}
		if e.t.After(now) { // some feeds stamp items in the future
			e.t = now
		}
		name := src.Name
		if src.Aggregator && e.outlet != "" {
			e.title = strings.TrimSuffix(e.title, " - "+e.outlet)
			if name = cleanOutlet(e.outlet); name == "" {
				continue
			}
		}
		name = canonOutlet(name)
		// Google News "summaries" are just the headline and the outlet's name again.
		if strings.EqualFold(e.summary, e.title) || (src.Aggregator && strings.HasPrefix(strings.ToLower(e.summary), strings.ToLower(e.title))) {
			e.summary = ""
		}
		id := e.id
		if id == "" {
			id = hash(e.url)
		}
		if src.Aggregator && strings.EqualFold(strings.TrimSpace(e.title), name) {
			continue // Google News sometimes lists an outlet's home page: the "headline" is just its name
		}
		if junk(name, e.title) || paidPost(name, e.title, e.cats) {
			continue
		}
		geo := detectGeo(e.title)
		// A country search also finds local outlets' wire stories about elsewhere ("UK PM says…" in Kuwait
		// Times): tag the search's country only when the headline names it, or names no country at all.
		if src.About != "" && len(geo) == 0 {
			geo = []string{src.About}
		}
		if len(geo) == 0 && src.Country != "" && !src.Aggregator {
			geo = []string{src.Country}
		}
		if geo == nil {
			geo = []string{} // "looked, found none": stops later builds re-checking carried items
		}
		items = append(items, Item{
			ID:        id,
			Title:     e.title,
			URL:       e.url,
			Source:    name,
			Category:  src.Category,
			Published: e.t.UTC().Format(time.RFC3339),
			Summary:   e.summary,
			Social:    social,
			Media:     detectMedia(e.media, e.url, e.title),
			Geo:       geo,
			Via:       detectVia(e.summary, name),
			Image:     e.image,
			t:         e.t,
		})
		if len(items) >= limit {
			break
		}
	}
	if len(items) == 0 && undated > 0 && undated == len(entries) {
		return nil, errors.New("no parseable dates in feed")
	}
	return items, nil
}

func get(client *http.Client, u, accept string) ([]byte, error) {
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", accept)
	resp, err := client.Do(req)
	if err != nil {
		return nil, shortErr(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if err != nil {
		return nil, shortErr(err)
	}
	return body, nil
}

var (
	tagRE   = regexp.MustCompile(`(?s)<[^>]*>`)
	brRE    = regexp.MustCompile(`(?i)<br\s*/?>`)
	spaceRE = regexp.MustCompile(`\s+`)
	punctRE = regexp.MustCompile(`[^\p{L}\p{N} ]+`)
)

func cleanText(s string) string {
	s = html.UnescapeString(s)
	s = tagRE.ReplaceAllString(s, " ")
	s = html.UnescapeString(s) // double-escaped feeds
	return strings.TrimSpace(spaceRE.ReplaceAllString(s, " "))
}

// splitPost turns a social post into a headline (its first line or sentence)
// and a summary (the rest).
func splitPost(text string) (title, summary string) {
	text = postURLRE.ReplaceAllString(text, "")
	defer func() { title = tidyPostTitle(title) }()
	var lines []string
	for _, l := range strings.Split(text, "\n") {
		if l = strings.TrimSpace(spaceRE.ReplaceAllString(l, " ")); l != "" {
			lines = append(lines, l)
		}
	}
	if len(lines) == 0 {
		return "", ""
	}
	title = lines[0]
	rest := strings.Join(lines[1:], " ")
	// A one-word or emoji-only first line ("BREAKING:", "🚨") isn't a headline.
	if utf8.RuneCountInString(title) < 25 && rest != "" {
		title, rest = title+" "+rest, ""
	}
	if utf8.RuneCountInString(title) > maxPostTitle {
		title, rest = cutTitle(title, rest)
	}
	return title, truncate(strings.TrimSpace(rest), 280)
}

// A headline from a post is at most this long: past it, it ends at the last full sentence that fits, or at a
// word with "…"; the rest goes to the summary.
const maxPostTitle = 110

// Words that end in a full stop without ending the sentence ("a devastating Nov. 2 attack").
var abbrevRE = regexp.MustCompile(`(?i)(^|[\s(])(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mr|mrs|ms|dr|st|gen|sen|rep|gov|lt|col|sgt|capt|prof|jr|sr|inc|corp|co|ltd|no|vs|u\.s|u\.k|u\.n|e\.u|d\.c|[a-z])\.$`)

func cutTitle(title, rest string) (string, string) {
	r := []rune(title)
	cut := -1
	for i := 40; i < maxPostTitle && i < len(r)-1; i++ {
		if (r[i] == '.' || r[i] == '!' || r[i] == '?') && r[i+1] == ' ' && !abbrevRE.MatchString(string(r[:i+1])) {
			cut = i + 1
		}
	}
	more := ""
	if cut < 0 { // no sentence ends in time: cut at a word
		cut = maxPostTitle
		for cut > 60 && r[cut] != ' ' {
			cut--
		}
		more = "…"
	}
	return strings.TrimSpace(string(r[:cut])) + more, strings.TrimSpace(strings.TrimSpace(string(r[cut:])) + " " + rest)
}

var ytIDRE = regexp.MustCompile(`(?:v=|/shorts/|youtu\.be/)([A-Za-z0-9_-]{11})`)

var (
	postURLRE  = regexp.MustCompile(`(?i)(https?://\S+|\b[a-z0-9-]+\.(rs|com|org|net|co|ly|gl|me|news|io|tv|uk)/\S*)`)
	leadSymRE  = regexp.MustCompile(`^[^\p{L}\p{N}"'“(#]+`)
	breakingRE = regexp.MustCompile(`(?i)^#?(breaking|urgent|just in|flash)\b\s*[:\-–—|]*\s*`)
	hashtagRE  = regexp.MustCompile(`#(\p{L})`)
)

// tidyPostTitle drops the emoji/flag/"BREAKING" decoration social posts lead with.
func tidyPostTitle(t string) string {
	for i := 0; i < 3; i++ {
		t = breakingRE.ReplaceAllString(leadSymRE.ReplaceAllString(t, ""), "")
	}
	return strings.TrimSpace(hashtagRE.ReplaceAllString(t, "$1"))
}

// Video and audio are recognised from the source's own markup when it has
// any, otherwise from well-known URL shapes and "Watch:"/"Listen:" titles.
// app.js mirrors these patterns for posts it polls live.
var (
	videoURLRE   = regexp.MustCompile(`(?i)(/videos?/|/av/|/watch/|/clip/|/live-video|youtube\.com/(watch|shorts|live)|youtu\.be/|vimeo\.com/|rumble\.com/|\.(mp4|m3u8|webm)(\?|$))`)
	audioURLRE   = regexp.MustCompile(`(?i)(/podcasts?/|/audio/|/sounds/|/listen/|/radio/|open\.spotify\.com/(episode|show)|podcasts\.apple\.com/|soundcloud\.com/|\.(mp3|m4a|ogg)(\?|$))`)
	videoTitleRE = regexp.MustCompile(`(?i)^(watch|video|live video)\s*[:|–—-]`)
	audioTitleRE = regexp.MustCompile(`(?i)^(listen|podcast|audio)\s*[:|–—-]`)
)

func detectMedia(hint, u, title string) string {
	switch {
	case hint != "":
		return hint
	case videoURLRE.MatchString(u) || videoTitleRE.MatchString(title):
		return "video"
	case audioURLRE.MatchString(u) || audioTitleRE.MatchString(title):
		return "audio"
	}
	return ""
}

// mediaFromType maps a MIME type or media:content medium to "video"/"audio".
func mediaFromType(s string) string {
	s = strings.ToLower(s)
	switch {
	case strings.HasPrefix(s, "video"):
		return "video"
	case strings.HasPrefix(s, "audio"):
		return "audio"
	}
	return ""
}

func normTitle(s string) string {
	return strings.TrimSpace(spaceRE.ReplaceAllString(punctRE.ReplaceAllString(strings.ToLower(s), " "), " "))
}

func normURL(s string) string {
	u, err := url.Parse(s)
	if err != nil {
		return s
	}
	return strings.ToLower(u.Host) + strings.TrimSuffix(u.Path, "/")
}

func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)[:n]
	return strings.TrimSpace(string(r)) + "…"
}

func matchesAny(res []*regexp.Regexp, s string) bool {
	for _, re := range res {
		if re.MatchString(s) {
			return true
		}
	}
	return false
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

func hash(s string) string {
	h := sha1.Sum([]byte(s))
	return hex.EncodeToString(h[:6])
}

func shortErr(err error) error {
	msg := err.Error()
	if len(msg) > 120 {
		msg = msg[:120]
	}
	return errors.New(msg)
}
