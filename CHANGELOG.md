# Changelog

The same notes appear on the site when you click the version number. They are kept in `PATCHES` in `site/ubo.js`.

## 1.4.3

- Rebuilt CSV download: one table with a row per owner, including the level, route, outcome and percentage limits.
- Clearer homepage, with example searches.
- Explains where the information comes from, why it cannot be hidden here, and how to ask Companies House to limit it.

## 1.4.2

- New footer, with a copyright year that updates itself.

## 1.4.1

- Dark theme is now the default. Choose light with the button at the top.
- Building societies, mutuals and charities are labelled when their number is from another register.
- Records holding both a charity number and a company number are traced using the company number.
- Names filed as "Example Association(The)" are matched correctly.
- Past owners no longer link to a company number that may not be theirs.
- Royal charter bodies, registered societies, charitable organisations and UK branches explain why no owner is listed.
- An owner recorded twice is listed once in the summary.

## 1.4.0

- New design, with light and dark themes.
- Search by company name, and by pressing Enter.
- Ownership summary and structure diagram.
- Excel download, and rebuilt PDF and CSV downloads.
- Countries are matched to one standard name, however Companies House recorded them.
- Company numbers with spaces, labels or missing zeros are now traced, with a name check.
- Shares, votes and other rights are shown separately.
- All owners are loaded, not just the first 25.
- Protected people, public bodies and overseas entities are labelled.
- Reasons are given when no owner is listed.
- Searches can be cancelled, and retry when Companies House is busy.
- Fixed a security issue with how names were displayed.
- Google Analytics now loads only after cookies are accepted.

## 1.3.3

- Re-worked export to PDF functionality.

## 1.3.2

- Improved error handling.

## 1.3.1

- Improved error handling.

## 1.3.0

- Re-worked export to PDF functionality.

## 1.2.9

- Re-worked export to PDF functionality.

## 1.2.8

- Added code to avoid infinite loops.

## 1.2.7

- Added cookie info page.
- Added cookie preference reset link.

## 1.2.6

- Updated styling and PDF generation.

## 1.2.5

- Code cleanup.

## 1.2.4

- Ceased UBOs/PSCs provides the date their engagement was ceased for individuals and non-UK entities where available.

## 1.2.3

- Ceased UBOs/PSCs provides the date their engagement was ceased where available.

## 1.2.2

- Expand UK definition.

## 1.2.1

- Added page numbers to PDF.
- Reformatted PDF.
- Ensured functional links in PDF.

## 1.2.0

- Added export to PDF.
- Added export to CSV.

## 1.1.3

- Added Patch table.
- Updated intro.
- Added Google analytics.

## 1.1.2

- Handle when CH returns FCA number (i.e. registration number >= 6).
- Improved the donation link.

## 1.1.1

- Handle "percent-registered-overseas-entity" to only return %.
- Handle "percent-limited-liability-partnership" to only return %.
- Handle "percent-or-more-as-a-member-of-a-firm" to only return %.
- Handle "percent-as-trust" to only return %.
- Handle companies incorporated by royal charter.
- Expand UK definition.

## 1.1.0

- Handle 429 error from API.
- Handle 404 error from API.
- Handle no CH number returned.
- Handle invalid CH number.
- Handle foreign overseas entities.
- Expand UK definition.
- Add reset button.

## 1.0.0

- Make the console show all of the PSC data returned.
- Remove any blank spaces from the company number before sending to API.
- Return CH link for corporate PSCs.
- Return no CH link for individual PSCs.
- Pad company number with 0's if &lt; 8.
- Handle "Loading.." not being removed.
- List company name of PSCs instead of company numbers.
- Ensure active/ceased status is listed.
- Ensure ceased entities are not recursively searched.
- Expand UK definition.
