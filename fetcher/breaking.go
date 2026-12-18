package main

// breaking.json: stories breaking right now, for the installed app's background alerts (sw.js), which
// can't run the page's own grouping, and for the ntfy.sh push alerts the workflow sends. Same rule as the
// page: 3+ different established outlets (configured news sources and known outlets, not social posts or
// unknown outlets found through an aggregator) report it within 45 minutes of each other, that burst began
// under 2 hours ago, and the story's first established report is under 3 hours old. Stories are grouped over the last 12 hours, so a story that broke this morning
// and is still being reported isn't "breaking" again.
//
// "alerted" remembers the headlines of stories already pushed (12 hours), so a story is pushed once even
// as its lead headline changes; "notify" lists the stories to push from this build.

import (
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
)

type BreakingStory struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	URL       string   `json:"url"`
	Source    string   `json:"source"`
	Sources   []string `json:"sources"`
	FirstSeen string   `json:"first_seen"`
	Newest    string   `json:"newest"`
}

type AlertedStory struct {
	Title string `json:"title"`
	At    string `json:"at"`
}

type BreakingOut struct {
	GeneratedAt string          `json:"generated_at"`
	Stories     []BreakingStory `json:"stories"`
	Notify      []BreakingStory `json:"notify"`
	Alerted     []AlertedStory  `json:"alerted"`
}

const (
	breakBurst    = 45 * time.Minute // 3 outlets within this long of each other…
	breakFor      = 2 * time.Hour    // …and that burst began this recently…
	breakNew      = 3 * time.Hour    // …and the story's first established report is this recent
	breakLookback = 12 * time.Hour   // how far back a story's first reports are looked for
	alertMemory   = 12 * time.Hour
	maxNotifyRun  = 3
	maxAlertedLen = 300
)

var groupStop = map[string]bool{}

// Headlines that make a poor lead for a story: comedy, opinion, explainers, videos, questions. Same list as
// WEAK_LEAD_RE in app.js.
var weakLeadRE = regexp.MustCompile(`(?i)(\blate[- ]night\b|\bkimmel\b|\bcolbert\b|\bfallon\b|\bseth meyers\b|\bsnl\b|saturday night live|\bdaily show\b|\bopinion\b|\bcolumn\b|\beditorial\b|\banalysis\b|\bexplainer\b|\bpodcast\b|\bquiz\b|\breview\b|^\s*(watch|video|listen|explained|what (we|to|you) know|in pictures|photos?)\b|\|\s*\p{Lu}[\p{L} .]+$|\?\s*$|[.!?]\s+And,?\s|\bnewsletter\b|\bnews brief\b|\bup first\b|\brundown\b)`)

func init() {
	for _, w := range strings.Fields("about above after again against also among amid amidst around because been before being below between both could does doing down during each from further have having here into itself just more most much near only other over said says same should some such than that their them then there these they this those through under until very were what when where which while with would your will year years week weeks today first last back news live update updates latest video watch report reports breaking urgent according officials official people told") {
		groupStop[w] = true
	}
}

// groupTokens mirrors tokens() in app.js: lower-case words of 4+ letters, minus filler.
func groupTokens(title string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.FieldsFunc(strings.ToLower(title), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		if len([]rune(w)) >= 4 && !groupStop[w] && strings.Trim(w, "0123456789") != "" {
			set[w] = true
		}
	}
	return set
}

// sameStory is the page's grouping rule: 3+ shared keywords, or 2 that make up a third of them.
func sameStory(a, b map[string]bool) bool {
	shared := 0
	for w := range b {
		if a[w] {
			shared++
		}
	}
	union := len(a) + len(b) - shared
	return shared >= 3 || (shared >= 2 && union > 0 && float64(shared)/float64(union) >= 0.34)
}

// prev is the previous breaking.json (nil if there was none or it couldn't be read). Nothing is pushed
// unless prev carries an "alerted" list, so a first build or a failed read can't send a burst of old stories.
func breakingNow(items []Item, established map[string]bool, prev *BreakingOut, wantPrev bool, now time.Time) BreakingOut {
	var recent []Item // newest first, like items
	for _, it := range items {
		if now.Sub(it.t) < breakLookback && !it.Social {
			recent = append(recent, it)
		}
	}
	toks := make([]map[string]bool, len(recent))
	for i, it := range recent {
		toks[i] = groupTokens(it.Title)
	}
	used := make([]bool, len(recent))
	out := []BreakingStory{} // "stories": [] when nothing is breaking (sw.js reads it), never null
	for a := range recent {
		if used[a] {
			continue
		}
		used[a] = true
		group := []int{a}
		for b := a + 1; b < len(recent); b++ {
			if !used[b] && sameStory(toks[a], toks[b]) {
				used[b] = true
				group = append(group, b)
			}
		}
		// Each established outlet's first report, oldest first.
		first := map[string]time.Time{}
		oldest := recent[a].t
		for _, i := range group {
			it := recent[i]
			if established[it.Source] {
				if t, ok := first[it.Source]; !ok || it.t.Before(t) {
					first[it.Source] = it.t
				}
			}
			if it.t.Before(oldest) {
				oldest = it.t
			}
		}
		burst, names := burstStart(first)
		var firstEst time.Time
		for _, t := range first {
			if firstEst.IsZero() || t.Before(firstEst) {
				firstEst = t
			}
		}
		if burst.IsZero() || now.Sub(burst) > breakFor || now.Sub(firstEst) > breakNew {
			continue
		}
		// The lead: an established outlet's plain news headline (not comedy, opinion or a video), newest first.
		lead, best := recent[a], -1
		for _, i := range group {
			it, score := recent[i], 0
			if established[it.Source] {
				score += 2
			}
			if !weakLeadRE.MatchString(it.Title) && it.Media != "video" {
				score++
			}
			if score > best {
				lead, best = it, score
			}
		}
		out = append(out, BreakingStory{ID: lead.ID, Title: tidyTitle(lead.Title), URL: lead.URL, Source: lead.Source, Sources: names,
			FirstSeen: oldest.Format(time.RFC3339), Newest: recent[a].Published})
	}
	sort.SliceStable(out, func(i, j int) bool { return len(out[i].Sources) > len(out[j].Sources) })
	if len(out) > 5 {
		out = out[:5]
	}

	// Push alerts: stories not like any headline alerted in the last 12 hours.
	alerted := []AlertedStory{}
	canNotify := wantPrev && prev != nil && prev.Alerted != nil
	if prev != nil {
		for _, a := range prev.Alerted {
			if t, err := time.Parse(time.RFC3339, a.At); err == nil && now.Sub(t) < alertMemory {
				alerted = append(alerted, a)
			}
		}
	}
	notify := []BreakingStory{}
	for _, s := range out {
		st := groupTokens(s.Title)
		seen, exact := false, false
		for _, a := range alerted {
			if a.Title == s.Title {
				exact = true
			}
			if sameStory(groupTokens(a.Title), st) {
				seen = true
			}
		}
		if !seen && canNotify && len(notify) < maxNotifyRun {
			notify = append(notify, s)
		}
		if !exact { // every lead headline is remembered, so the story is still recognised as it's reworded
			alerted = append(alerted, AlertedStory{Title: s.Title, At: now.Format(time.RFC3339)})
		}
	}
	if len(alerted) > maxAlertedLen {
		alerted = alerted[len(alerted)-maxAlertedLen:]
	}
	return BreakingOut{GeneratedAt: now.Format(time.RFC3339), Stories: out, Notify: notify, Alerted: alerted}
}

// burstStart finds the first time 3 different outlets reported within breakBurst of each other, and
// returns it with every outlet that has reported so far (nil time if it never happened).
func burstStart(first map[string]time.Time) (time.Time, []string) {
	type rep struct {
		src string
		t   time.Time
	}
	var reps []rep
	for s, t := range first {
		reps = append(reps, rep{s, t})
	}
	sort.Slice(reps, func(i, j int) bool { return reps[i].t.Before(reps[j].t) })
	names := make([]string, len(reps))
	for i, r := range reps {
		names[i] = r.src
	}
	for i := 0; i+2 < len(reps); i++ {
		if reps[i+2].t.Sub(reps[i].t) <= breakBurst {
			return reps[i].t, names
		}
	}
	return time.Time{}, names
}

// tidyTitle drops an outlet's label in front of a headline ("India news: ", "Iran war live: "), like
// PREFIX_RE in app.js.
var titlePrefixRE = regexp.MustCompile(`(?i)^\s*((?:[\p{L}\p{N}.'’&]+\s+){0,3}?(?:news|live(?:\s+(?:updates?|blog|coverage))?|updates?)|watch\s+live|breaking(?:\s+news)?|just\s+in|urgent|flash)\s*[:|–—]\s*`)

func tidyTitle(t string) string {
	m := titlePrefixRE.FindStringSubmatch(t)
	if m == nil || len(t)-len(m[0]) < 15 || regexp.MustCompile(`(?i)^(good|bad|fake|big|great|the)\s+news\b`).MatchString(m[1]) {
		return t
	}
	return t[len(m[0]):]
}
