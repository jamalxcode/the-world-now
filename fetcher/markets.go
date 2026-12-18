package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sync"
	"time"
)

// Market moves shown next to business headlines ("BoJ hike · USD/JPY −0.8%"). Prices come from Yahoo
// Finance's public chart endpoint (no key). Match is a regular expression (JavaScript syntax, case-insensitive)
// the page tests headlines against; the first market whose pattern matches is shown.
type market struct {
	Symbol string `json:"symbol"`
	Label  string `json:"label"`
	Match  string `json:"match"`
}

type quote struct {
	market
	Price     float64 `json:"price"`
	ChangePct float64 `json:"change_pct"`
	Currency  string  `json:"currency,omitempty"`
	Time      string  `json:"time"`
}

var markets = []market{
	{"NVDA", "Nvidia", `\bnvidia\b`},
	{"TSLA", "Tesla", `\btesla\b`},
	{"AAPL", "Apple", `\bapple\b(?!\s*(pie|cider|orchard))`},
	{"MSFT", "Microsoft", `\bmicrosoft\b`},
	{"AMZN", "Amazon", `\bamazon\b(?!\s*(rainforest|basin|river))`},
	{"GOOGL", "Alphabet", `\b(alphabet|google)\b`},
	{"META", "Meta", `\bmeta\b(?!\s*data)|\bfacebook\b|\binstagram\b`},
	{"MU", "Micron", `\bmicron\b`},
	{"BA", "Boeing", `\bboeing\b`},
	{"2222.SR", "Aramco", `\baramco\b`},
	{"JPY=X", "USD/JPY", `\byen\b|bank of japan|\bboj\b|japan('s)? .*(inflation|rate|economy|bond)`},
	{"CNY=X", "USD/CNY", `\byuan\b|renminbi|people's bank of china|\bpboc\b`},
	{"EURUSD=X", "EUR/USD", `\beuro\b(?!\s*20)|\becb\b|european central bank|eurozone`},
	{"GBPUSD=X", "GBP/USD", `\bpound\b|\bsterling\b|bank of england|\bboe\b`},
	{"INR=X", "USD/INR", `\brupee\b|reserve bank of india|\brbi\b`},
	{"TRY=X", "USD/TRY", `\blira\b|turkish central bank`},
	{"BZ=F", "Brent oil", `\boil\b|\bcrude\b|\bopec\+?|\bbrent\b|\bpetrol(eum)?\b`},
	{"NG=F", "Natural gas", `natural gas|\blng\b`},
	{"GC=F", "Gold", `\bgold\b(?!en)`},
	{"BTC-USD", "Bitcoin", `\bbitcoin\b|\bcrypto(currency|currencies)?\b`},
	{"^N225", "Nikkei", `\bnikkei\b|tokyo stocks|japanese stocks`},
	{"^HSI", "Hang Seng", `hang seng|hong kong stocks`},
	{"000001.SS", "Shanghai", `shanghai composite|china stocks|chinese stocks`},
	{"^STOXX50E", "Euro Stoxx 50", `european stocks|european shares|stoxx`},
	{"^FTSE", "FTSE 100", `\bftse\b|london stocks`},
	{"^IXIC", "Nasdaq", `\bnasdaq\b|tech stocks`},
	{"^GSPC", "S&P 500", `wall street|\bs&p\b|dow jones|\bfed\b|federal reserve|\bu\.?s\.? (stocks|shares|markets?)`},
}

// writeMarkets fetches every market in parallel and writes those that answered. It fails only if none did.
func writeMarkets(path string) error {
	client := &http.Client{Timeout: 15 * time.Second}
	out := make([]*quote, len(markets))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for i, m := range markets {
		wg.Add(1)
		go func(i int, m market) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			q, err := fetchQuote(client, m)
			if err != nil {
				fmt.Printf("market %s: %v\n", m.Symbol, err)
				return
			}
			out[i] = q
		}(i, m)
	}
	wg.Wait()
	var got []*quote
	for _, q := range out {
		if q != nil {
			got = append(got, q)
		}
	}
	fmt.Printf("markets: %d of %d\n", len(got), len(markets))
	if len(got) == 0 {
		return fmt.Errorf("no market answered")
	}
	writeJSON(path, map[string]any{"generated_at": time.Now().UTC().Format(time.RFC3339), "quotes": got})
	return nil
}

func fetchQuote(client *http.Client, m market) (*quote, error) {
	req, _ := http.NewRequest("GET", "https://query1.finance.yahoo.com/v8/finance/chart/"+url.PathEscape(m.Symbol)+"?range=5d&interval=1d", nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; TheWorldNow/1.0; +https://news.sala.company)")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	var body struct {
		Chart struct {
			Result []struct {
				Meta struct {
					Currency           string  `json:"currency"`
					RegularMarketPrice float64 `json:"regularMarketPrice"`
					ChartPreviousClose float64 `json:"chartPreviousClose"`
					PreviousClose      float64 `json:"previousClose"`
					RegularMarketTime  int64   `json:"regularMarketTime"`
				} `json:"meta"`
				Indicators struct {
					Quote []struct {
						Close []*float64 `json:"close"`
					} `json:"quote"`
				} `json:"indicators"`
			} `json:"result"`
		} `json:"chart"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return nil, err
	}
	if len(body.Chart.Result) == 0 {
		return nil, fmt.Errorf("no result")
	}
	r := body.Chart.Result[0]
	price := r.Meta.RegularMarketPrice
	// The day's change: against the last daily close before the current one.
	prev := 0.0
	if len(r.Indicators.Quote) > 0 {
		var closes []float64
		for _, c := range r.Indicators.Quote[0].Close {
			if c != nil {
				closes = append(closes, *c)
			}
		}
		if len(closes) >= 2 {
			prev = closes[len(closes)-2]
		}
	}
	if prev == 0 {
		prev = r.Meta.PreviousClose
	}
	if price == 0 || prev == 0 {
		return nil, fmt.Errorf("no price")
	}
	return &quote{market: m, Price: price, ChangePct: (price - prev) / prev * 100, Currency: r.Meta.Currency,
		Time: time.Unix(r.Meta.RegularMarketTime, 0).UTC().Format(time.RFC3339)}, nil
}
