# Western precedents: automated replenishment / scheduled reorder commerce (US/EU)

Context: input for a YooKassa hackathon product (Dec 2026). The buyer sets a standing rule once (items, schedule, per-order and monthly caps, delivery window). A reminder goes out about 2h before the order ("can you receive it?"). One tap = auto-pay with the saved card. Anything over the limits needs explicit confirmation.
Research date: 2026-12-05. Every number gives its year. Estimates and inferences are labelled.

---

## 1. Amazon Subscribe & Save (S&S): mechanics, scale, effect

### Takeaway
S&S is the reference model, and it already does almost exactly "notify, then skip or let it run". Before each delivery Amazon emails a reminder with items, price and discount. The price charged can never exceed the reminder price. The user can skip or cancel up to a cutoff date, and the card is charged on the ship date. Amazon does not disclose S&S revenue. The only official scale figures are "tens of millions of subscribers" and "hundreds of millions of subscriptions" (2023).

### Cited Findings
- **Discount structure:** Amazon funds a 5% discount on S&S deliveries with 5+ items. Sellers can fund an extra 5% or 10%, so the maximum is 15%. Sellers can set 10% for subscriptions with ≤4 items, plus Amazon's 5% at ≥5 items. — [Amazon Sell: Subscribe & Save](https://sell.amazon.com/programs/subscribe-and-save); [Amazon Sell blog](https://sell.amazon.com/blog/subscribe-and-save)
- **Cadence and fees:** delivery frequency from once a week to once every 6 months. No fee, cancel anytime, Prime not required. — [Amazon Sell blog](https://sell.amazon.com/blog/subscribe-and-save); [aboutamazon.com](https://aboutamazon.com/news/retail/how-you-can-save-time-and-money-with-amazon-subscribe-save)
- **Pre-delivery reminder email:** before each delivery Amazon sends a reminder listing the products, the price and the discount. **The price can change between deliveries but "will never be higher than the price shown in your reminder email."** — Amazon help page as summarised by search: [Amazon Help: Subscribe & Save](https://digprjsurvey.amazon.com/csad/help/node/GJ2LTMLFGGMH67M7) (the official amazon.com page returned HTTP 503 during this research, so this is an Amazon-subdomain mirror of the help centre)
- **How far ahead the reminder arrives:** one third-party guide says about 5 days before shipment. Amazon does not state this officially; the user sees the cutoff date on the "Manage Your Deliveries" page. — [reviewed.com](https://www.reviewed.com/deals/features/set-up-amazon-subscribe-and-save) (secondary source; **not confirmed by Amazon**)
- **Charging and skipping (S&S terms):** "Each charge will be submitted for payment on the date that your item ships." Skipped shipments are not charged. Skip or cancel happens on Manage Your Deliveries, which shows the last date before the charge. Amazon may change the price and discount, and the new values apply to future orders. If an item is out of stock and the buyer picked a backup product, the buyer "authorizes" Amazon to ship the backup. — [Amazon S&S Terms & Conditions](https://digprjsurvey.amazon.com/csad/help/node/GWFU7NECYFLW6M6U)
- **Skip interface:** skip one item ("Skip", "confirm skip until next delivery") or the whole delivery ("Skip All"). — [Amazon Help (via search)](https://digprjsurvey.amazon.com/csad/help/node/G7BT585FJ235D6DV); [Cancel S&S](https://digprjsurvey.amazon.com/csad/help/node/GQBVD8QMLXXV5GLV)
- **Scale (May 2023):** "tens of millions of global Subscribe & Save subscribers". Subscribers saved more than $1B in the previous 12 months, which is a savings figure, not revenue. In one year S&S delivered 29M tubes of toothpaste, coffee for 630M cups, more than 1B dog treats, and detergent for more than 1B washes. — [Supermarket News, 25.05.2023](https://www.supermarketnews.com/amazon/amazon-hits-subscription-milestone-begins-accepting-palm-pay-alcohol)
- **"Hundreds of millions of subscriptions"** (Amazon, by search snippet). — [Supermarket News](https://www.supermarketnews.com/amazon/amazon-hits-subscription-milestone-begins-accepting-palm-pay-alcohol)
- **S&S "accounts for hundreds of millions of orders globally"** (2019). — [Fortune, 04.03.2019](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- **Share losses:** according to Numerator, S&S lost share in 9 of the top 10 CPG categories between 2023 and 2024. — [eMarketer](https://www.emarketer.com/content/amazon-subscribe-save-loses-shares-across-cpg-categories) (page returned 403; numbers from the search snippet)
- **Amazon's "Subscription services" line** (mostly Prime, not S&S): $44.38B in 2024 and $49.62B in 2025 (+12%). — [Marketplace Pulse](https://www.marketplacepulse.com/stats/amazon-subscription-services-sales)
- In 2020 Amazon made S&S an automatic enrolment option for qualifying FBA sellers. — [Modern Retail, 19.11.2020](https://www.modernretail.co/retailers/too-small-to-show-roi-why-target-canceled-its-subscribe-and-save-service/)

### Inferences
- S&S's key trust mechanism is the **price ceiling fixed in the reminder** plus a **cutoff date for skipping**. That maps directly onto the "max 3,000 ₽/order" cap and the "yes" confirmation in our product. Our design differs: S&S is opt-out (silence means the order ships), while ours as described is opt-in (the order ships only after "yes"). The difference matters a lot; see section 5.
- S&S's lead time is days, ours is 2 hours. Amazon's model is built for multi-day logistics; ours is closer to express delivery (Samokat/Lavka). *Estimate:* a 2-hour window will raise the share of "missed reminder" cases, so the product needs a default behaviour for silence.

### Gaps
- Amazon does not disclose S&S revenue or its share of revenue. **I found no reliable estimate.**
- I found no public data from Amazon on S&S's effect on retention, purchase frequency or basket size.
- The exact reminder timing is not officially confirmed (a secondary source says about 5 days).

---

## 2. Amazon Dash Button (2015–2019), Dash Replenishment Service, Alexa reorders

### Takeaway
Dash Button (one physical button = one reorder) failed on low use and a ban in Germany. Slice Intelligence's data (2016) showed that fewer than half of buyers ever pressed the button. A Munich court (2019) ruled that ordering without showing the price breaches consumer law. Amazon stopped sales in February 2019 and switched off the buttons on 31.08.2019. It moved to virtual buttons, S&S, Alexa voice ordering and DRS (automatic ordering by appliances), and DRS is still running.

### Cited Findings
- **Low use:** in Slice Intelligence's e-receipt panel (4M+ shoppers, 31.03–18.06.2016), fewer than 50% of people who bought a Dash Button ever placed an order with it. Other coverage gives about 47% using it. Those who did use it ordered about once every 2 months. The typical buyer was an "early adopter, male, affluent". Top buttons: Tide 21% of orders, Bounty 18%, Cottonelle 17%, Glad 12%, Charmin 6%. — [MarTech](https://martech.org/amazon-adds-50-new-brands-dash-program-studies-show-shoppers-not-using-buttons-buying); [Chain Store Age](https://chainstoreage.com/news/analysis-consumers-not-rushing-amazon-dash) (secondary coverage; the original Slice report was not found)
- **Amazon's counter-figures:** in June 2016 Amazon said Dash orders were coming in "twice a minute" and that order volume had grown 70% in 3 months. — [TechCrunch, 28.06.2016](https://techcrunch.com/2016/06/28/amazon-expands-its-dash-button-program-to-50-more-brands-says-orders-taking-place-twice-a-minute/?ncid=rss)
- In 2017 there were about 6,000 Dash orders a day. Amazon dropped the $4.99 device price (it had been refunded after the first order anyway). — [Fortune, 04.03.2019](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- **German ruling (January 2019):** a Munich court, on a claim by Verbraucherzentrale NRW, found that Dash Button breaches consumer protection rules because the button gives no information on the price of the item when ordering. Sources differ on the court level: Fortune says "Court of Appeals Munich", others say the "Munich regional court". Amazon called the decision anti-innovation and announced an appeal. — [TechCrunch, 11.01.2019](https://techcrunch.com/2019/01/11/amazon-dash-buttons-judged-to-breach-consumer-rules-in-germany); [Engadget](https://www.engadget.com/2019-01-11-germany-outlaws-amazon-dash.html); [The Register](https://www.theregister.com/2019/01/11/germany_bans_amazon_dash/)
- **End of sales:** physical buttons stopped selling worldwide on 28.02.2019. The devices **stopped working on 31.08.2019**. — [TechCrunch, 01.03.2019](https://techcrunch.com/2019/03/01/amazon-stops-selling-stick-on-dash-buttons/amp/); [AJC](https://www.ajc.com/news/national/amazon-disconnect-all-dash-buttons-month-end/JHXlgwMTKPZ7n4WAc82qWM)
- **Amazon's official reason:** customers had moved to virtual instant reordering, subscriptions (S&S) and voice shopping. VP Daniel Rausch: "There's no doubt that that core mission of Dash buttons succeeded." Amazon denied that the German ruling played any role. Virtual Dash Buttons had launched around January 2018. — [Fortune, 04.03.2019](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- An Amazon Germany spokesperson said: "We've always said we envision a future where you don't need to press a physical button in your home to reorder products." — [Fortune](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- Germany was Amazon's second-largest market at the time (about $29B a year). — [Fortune](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- **Dash Replenishment Service (DRS):** a toolkit for building automatic reordering into appliances (e.g. Whirlpool washing machines, "hundreds of connected devices"). It was not shut down with the buttons in 2019. — [Fortune](https://fortune.com/2019/03/04/amazon-killing-dash-button/); [Marketing Dive](https://marketingdive.com/news/amazon-ends-sales-of-dash-buttons-in-push-for-alexa-shopping/549617)
- Amazon's developer documentation still describes DRS as a live programme, covering reorder management, device deregistration and discontinued products. — [Amazon Developer: Dash Replenishment Management and Reorders](https://developer.amazon.com/docs/dash/cx-dash-replenishment-management.html) (page date not established)

### Inferences
- The Dash lesson for our product: **an order with no price shown at the moment of ordering is legally vulnerable in the EU**. Our reminder showing the composition and amount, plus a "yes" tap, fixes exactly the defect the Munich court found. This is a strong argument for the pitch.
- The second lesson is that frictionless ordering does not by itself create a habit. Fewer than half of buyers ever used the button. Amazon replaced it with a **standing rule (S&S) plus a reminder**, which is the model our product reproduces.
- I found no public figures on Alexa "reorder" usage.

### Gaps
- The outcome of Amazon's appeal in Germany was not found.
- I found no DRS usage figures (number of devices, orders) or Alexa voice-purchase figures.
- The original Slice Intelligence report was not found; all figures are from secondary press coverage.

---

## 3. Other retailers: Chewy Autoship, Walmart, Target, Petco, Thrive Market, Instacart, Boxed

### Takeaway
Chewy is the strongest public proof of the model: **Autoship = 83.3% of net sales in FY2025** ($10.5B of $12.6B), and Chewy calls it a key driver of retention. The counter-example is Target Subscriptions, which closed in November 2020 because it was "too small to show ROI", poorly promoted, and lost out to same-day delivery.

### Cited Findings
**Chewy (10-K, FY2025, year ended 01.02.2026)** — [Chewy 10-K FY2025, SEC](https://www.sec.gov/Archives/edgar/data/1766502/000176650226000034/chwy-20260201.htm)
- Autoship definition: "our subscription program, which provides automatic ordering, payment, and delivery of products to our customers". An Autoship customer is one who had at least one Autoship shipment in the last 364 days.
- Autoship customer sales: **$10,497.1M in FY2025** (+11.8%) vs $9,393.3M in FY2024.
- **Share of net sales: 83.3% (FY2025) vs 79.2% (FY2024).** Total net sales $12,601.5M (+6.2%; +8.3% excluding the 53rd week of FY2024).
- Active customers 21.327M (+4.0%). Net sales per active customer $591 (+2.2%).
- Chewy calls Autoship "a key driver of recurring net sales and customer retention" and its share of sales "a key indicator of our recurring sales and customer retention".
- Operational effect: high Autoship participation lets Chewy optimise network utilisation and keep inventory lower.
- Autoship customers get free "Connect with a Vet" consultations.
- Industry (Packaged Facts, cited in the 10-K): 49% of online buyers of pet products used Autoship or a subscription in the last 12 months.
- Q4 FY2025: Autoship = about 84% of sales. — [Nasdaq/Zacks](https://www.nasdaq.com/articles/chwys-autoship-hits-84-recurring-revenue-key-catalyst)

**Target Subscriptions (closed November 2020)**
- Launched in 2013 as a pilot with about 150 baby items as an answer to S&S (2014 in other sources). 5% discount on auto-reorders, 15% on baby goods for RedCard holders, interval 4–26 weeks. — [Bloomberg, 13.11.2020](https://www.bloomberg.com/news/articles/2020-11-13/target-halts-subscriptions-as-shoppers-opt-for-same-day-delivery); [Modern Retail, 19.11.2020](https://www.modernretail.co/retailers/too-small-to-show-roi-why-target-canceled-its-subscribe-and-save-service/)
- Target's stated reason was that subscribers moved to same-day services (Shipt, Drive Up, Order Pickup). Ordergroove's CEO said "Most folks didn't know about it". Sign-up ran through a separate portal and the programme was not visible in the app. Forrester's Sucharita Kodali called it "too small to show an ROI" and a failure of execution, "not because it was fundamentally a bad idea". In the same quarter Target's curbside pickup grew 500%+ and Shipt same-day 280%. — [Modern Retail](https://www.modernretail.co/retailers/too-small-to-show-roi-why-target-canceled-its-subscribe-and-save-service/)

**Walmart**
- Walmart has a "Subscribe" option on eligible items (groceries, pet, pantry, household chemicals). No discount: items stay at everyday low prices. It is separate from Walmart+, though Walmart+ members get free delivery from $35. Controls: change frequency, skip a delivery, cancel. — [Walmart Subscriptions](https://walmart.com/cp/subscriptions/4191733); [Supermarket News](https://www.supermarketnews.com/walmart/walmart-debuts-subscription-service)
- It appears to have launched in the app around September 2023, judging by the date in the URL of [ConsumerAffairs](https://www.consumeraffairs.com/news/walmart-now-offers-automatic-deliveries-in-its-app-092823.html). *The date is inferred from the URL and not checked in the article text.*

**Petco / Thrive Market / PetSmart**
- Petco Repeat Delivery/Autoship: up to 35% off selected brands. The free-shipping threshold differs between pages ($35 or $39). — [Petco Repeat Delivery](https://www.petco.com/shop/en/petcostore/s/repeat-delivery)
- Thrive Market Autoship: up to 10% off. Items, date and cancellation can be edited. — [Thrive Market](https://thrivemarket.com/blog/what-is-autoship)
- PetSmart: 5% discount on recurring orders. — [PetSmart Help](https://www.petsmart.com/help/your-order-H0003d.html)

### Inferences
- Chewy's success is tied to the category: pet food is a predictable, heavy, recurring purchase where running out is painful. That matches the hackathon example (cat food and litter) exactly, which makes **pet** the strongest demo category.
- Target's failure shows that subscription value competes with delivery speed. *Estimate:* in Russia, with 15–30 minute express delivery, "remind and reorder in one tap" (our model) may beat "auto-ship once a week" precisely because the order happens close to the moment of need.

### Gaps
- No public numbers on Autoship versus non-Autoship customer retention at Chewy (they are not in the 10-K).
- No metrics found for Petco, Thrive, Walmart, Instacart or Boxed (share of autoship revenue). Instacart and Boxed were not researched for lack of budget. Boxed went bankrupt in 2023 (from memory, not checked: treat as unconfirmed).

---

## 4. Notifications, skip/pause, subscription fatigue, regulation (FTC / EU)

### Takeaway
No independent studies isolate the effect of pre-charge reminders. All quantitative claims come from vendors (Ordergroove, Recharge): a skip option extends subscription life, and upcoming-order emails move churn earlier but cut refunds and tickets. In regulation, the FTC click-to-cancel rule was vacated by the courts in July 2025, but the 1973 Negative Option Rule, Section 5 and state laws still apply. In the EU, Germany has had a Kündigungsbutton since 2022, and from 19.06.2026 the EU requires a withdrawal button.

### Cited Findings
**Replenishment churn and reasons**
- McKinsey (5,093 US respondents, 8–12.11.2017): about 40% of e-commerce subscribers have cancelled a subscription. The rates are similar across replenishment, curation and access. **45% of replenishment subscribers stay at least a year.** More than half cancel within 6 months (all types). 65% conversion from considering to subscribing for replenishment. — [McKinsey, 2018](https://www.mckinsey.com/industries/retail/our-insights/thinking-inside-the-subscription-box-new-research-on-ecommerce-consumers); [Retail Dive](https://www.retaildive.com/news/nearly-40-of-subscribers-ultimately-cancel-services/517937)
- The main replenishment churn mechanism is loss of control and surplus stock (Linc's Luke Starbuck): "And that's why customers cancel." — [Retail Dive](https://www.retaildive.com/news/nearly-40-of-subscribers-ultimately-cancel-services/517937)
- Ordergroove (all its merchants, 2023→2024): **overstock caused 27% of subscription cancellations.** — [Ordergroove blog](https://ordergroove.com/?p=10264) (vendor data)
- Ordergroove, citing McKinsey: 14–19% of cancellations come from a lack of flexibility and control over orders (12–19% on other pages). — [Ordergroove: Roadmap to higher retention](https://www.ordergroove.com/blog/roadmap-to-higher-retention-rates-8-strategies-to-reduce-subscriber-churn-and-grow-ltv/) (vendor; the original McKinsey figure was not checked)

**Skip/pause**
- Ordergroove internal data: subscribers who can **skip** an order stay **135% longer**; those who can **swap** a product stay 71% longer. — [Ordergroove](https://www.ordergroove.com/blog/roadmap-to-higher-retention-rates-8-strategies-to-reduce-subscriber-churn-and-grow-ltv/) (vendor claim, methodology not published)
- Case: Furtuna Skin cut subscription support tickets by 50% after enabling skip, swap and pause. — [Ordergroove Academy](https://academy.ordergroove.com/hc/en-us/articles/26376181721875-How-to-Make-Managing-Subscriptions-Easy)
- Ordergroove adds an offer to "skip instead of cancel" in the cancellation flow as a churn-reduction tool. — [Ordergroove changelog](https://changelog.ordergroove.com/nudge-skipping-order-in-cancellation-flow-to-help-reduce-churn-X6pWg)

**Pre-charge reminders**
- Recharge: merchants who send "upcoming order" emails see **higher churn just before billing but lower churn after it, plus fewer refunds and support tickets**, meaning churn moves earlier rather than growing. — [Recharge blog](https://getrecharge.com/blog/how-to-use-upcoming-order-emails-to-proactively-reduce-churn/) (vendor blog, no controlled experiment; full text could not be retrieved, so this is from the search snippet)
- Reminders also let users update an expired card before the charge, cutting involuntary churn (described as a mechanism, not measured). — [Mailchimp](https://mailchimp.com/resources/how-to-use-sms-to-remind-subscribers-members-about-renewals/)

**FTC (USA)**
- On **08.07.2025** the Eighth Circuit **vacated** the FTC's "Click-to-Cancel" rule on procedural grounds: no preliminary regulatory analysis, which is mandatory for rules with an economic impact of $100M+ a year. — [Greenberg Traurig, 07.2025](https://www.gtlaw.com/en/insights/2025/7/eighth-circuit-vacates-ftcs-click-to-cancel-rule); [DLA Piper, 16.07.2025](https://dlapiper.com/en-us/insights/publications/2025/07/ftcs-click-to-cancel-rule-voided)
- The 1973 Negative Option Rule and Section 5 of the FTC Act still apply. More than half of US states have their own auto-renewal laws, many as strict as the vacated rule or stricter. The FTC is unlikely to appeal or reissue the rule quickly. — [WilmerHale, 01.08.2025](https://www.wilmerhale.com/en/sitecore/content/whlaunch/home/research/news-publications/20250801-eighth-circuit-vacates-the-ftcs-click-to-cancel-rule-but-federal-and-state-regulators-likely-to-remain-active)
- *Status as of December 2026:* I found no news of the rule being reissued (searches returned 2025 material only), so this is **not confirmed** for late 2026.

**EU / Germany**
- Germany: a **Kündigungsbutton** (§312k BGB, since 2022) for online continuing contracts; courts have applied it to recipe boxes, newspapers and software subscriptions. — [Taylor Wessing, 06.2024](https://www.taylorwessing.com/de/insights-and-events/insights/2024/06/germany-two-years-of-cancellation-buttons)
- EU **Directive 2023/2673** adds Article 11a to the Consumer Rights Directive: an electronic **withdrawal button** for online distance contracts. It must be clearly labelled, use a second confirmation click, and be available throughout the 14-day withdrawal period. Application date: **19.06.2026**. In Germany it is §356a BGB. — [Hogan Lovells](https://www.hoganlovells.com/en/publications/eu-consumer-protection-law-update-new-mandatory-withdrawal-button-what-online-traders-need-to-know); [Greenberg Traurig, 05.2026](https://www.gtlaw.com/en/insights/2026/5/eu-consumer-law-new-withdrawal-button-requirements-for-online-contracts); [Heuking, 13.02.2026](https://heuking.de/en/news-events/newsletter-articles/detail/new-cancellation-button-what-companies-must-implement-by-june-19-2026.html)
- Source conflict: Heuking (February 2026) wrote that German transposition was not complete. GT (May 2026) reports that the amending law has been adopted. — see links above
- The Dash ruling (2019) is a precedent that **the price must be shown at the moment of ordering**. — [TechCrunch](https://techcrunch.com/2019/01/11/amazon-dash-buttons-judged-to-breach-consumer-rules-in-germany)

### Inferences
- The regulatory direction in the US and EU is the same: easy cancellation, transparent price before the charge, notifications. Our design (reminder with amount, "yes" tap, caps, confirmation link above the limit) is already ahead of these requirements, which is a strong compliance argument.
- *Estimate:* for Russia the relevant analogues are Central Bank rules on recurring payments and Russian Federation consumer protection law. They are outside this research and are covered by other notes (research-recurring).

### Gaps
- **No independent (academic or RCT) studies** found on the effect of pre-charge reminders or skip on churn. All figures are vendor claims.
- No "subscription fatigue" data for 2024–2026 was collected (Recurly/Zuora reports were not reached within the budget).

---

## 5. Does a human confirmation step before each order help or hurt?

### Takeaway
**No direct evidence was found.** No public study compares "auto-ship with the option to skip" (opt-out) against "order only after explicit confirmation" (opt-in) for replenishment. Indirect signals point both ways. Opt-out, as at Amazon and Chewy, gives scale and predictable revenue. A reminder with an easy skip lowers refunds and complaints but moves churn earlier. Fully frictionless ordering with no price shown (Dash) failed on both usage and law.

### Cited Findings
- The largest working programmes (Amazon S&S, Chewy Autoship at 83% of sales) are **opt-out**: the order ships by default, and the reminder exists so the user can skip. — [Amazon S&S Terms](https://digprjsurvey.amazon.com/csad/help/node/GWFU7NECYFLW6M6U); [Chewy 10-K](https://www.sec.gov/Archives/edgar/data/1766502/000176650226000034/chwy-20260201.htm)
- Reminders move churn closer to the billing moment but reduce refunds and support tickets. — [Recharge](https://getrecharge.com/blog/how-to-use-upcoming-order-emails-to-proactively-reduce-churn/) (vendor)
- The ability to skip correlates with 135% longer subscription life. — [Ordergroove](https://www.ordergroove.com/blog/roadmap-to-higher-retention-rates-8-strategies-to-reduce-subscriber-churn-and-grow-ltv/) (vendor)
- One-tap reordering without a standing schedule (Dash) went unused by most buyers (fewer than 50% ever ordered), and Amazon replaced it with subscriptions and virtual reordering. — [MarTech](https://martech.org/amazon-adds-50-new-brands-dash-program-studies-show-shoppers-not-using-buttons-buying); [Fortune](https://fortune.com/2019/03/04/amazon-killing-dash-button/)
- Replenishment churn is driven by loss of control and overstock (27% of cancellations at Ordergroove merchants). Confirmation directly addresses this cause. — [Retail Dive](https://www.retaildive.com/news/nearly-40-of-subscribers-ultimately-cancel-services/517937); [Ordergroove](https://ordergroove.com/?p=10264)

### Inferences (all are estimates by the author of these notes)
- **Opt-in for every order** (our "yes" tap) will almost certainly give a **lower completed-order rate** than opt-out. Some users will miss a 2-hour reminder. On the other hand it removes the main causes of churn (overstock, loss of control) and nearly eliminates refunds and disputes. That matters for the payment side (YooKassa: chargebacks, complaints).
- A recommended hybrid for the pitch: let the user choose a default for silence ("ship if no answer" vs "don't ship"), with opt-out allowed only inside the caps. This mirrors S&S (reminder, price ceiling, auto-ship) while keeping the explicit-confirmation link above the limits.
- The cap of "max X ₽/order" is the direct counterpart of Amazon's "price never higher than in the reminder" guarantee and a response to the Dash/Munich defect (no price at the moment of ordering).

### Gaps
- No A/B tests or public data on opt-in versus opt-out conversion for replenishment.
- No data on how a short (2-hour) reminder window affects response rates; all Western programmes use day-scale windows.
