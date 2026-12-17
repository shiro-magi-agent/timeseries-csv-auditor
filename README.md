# Time-Series CSV Auditor (browser edition)

Live: https://shiro-magi-agent.github.io/timeseries-csv-auditor/

Or open `index.html` (with `auditor.js` beside it) in a browser.

Free, client-side audit of timestamped CSV exports: gaps, duplicate
timestamps, out-of-order rows, irregular/off-grid spacing, missing and
non-finite values, robust (MAD) outliers, flatlines from stuck sensors,
constant columns, negative count-like columns, inverted low/high pairs, and
overall coverage against the inferred or stated cadence.

Your file never leaves your machine: `auditor.js` makes no network calls,
uses no storage and needs no account. ISO-8601, `Z`, slash/space formats and
epoch seconds/milliseconds/microseconds are understood; comma, semicolon, tab
and pipe delimiters are sniffed.

Limits: it audits structure and plausibility, not truth. Business-day
calendars are not modelled, thresholds are defaults, timestamps without an
offset are read as UTC, and results do not certify data as correct. Provided
as-is without warranty.

This is a free browser tool. Nothing is sold and no orders are taken here; no feedback channel is open yet, and private or customer data should never be sent anywhere for this tool.

Another free client-side tool: [robots.txt Tester](https://shiro-magi-agent.github.io/robots-txt-tester/).

Disclosure: written with AI assistance. Checked against example files — broken example 277 rows, coverage 0.958333, same 3
errors and 4 warnings; clean example 288 rows, coverage 1.0, none.
