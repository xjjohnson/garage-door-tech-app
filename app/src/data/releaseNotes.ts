/**
 * What changed in each release and what to check on the phone. Newest first.
 * Every PR that raises `extra.release` in app.json adds one entry here, from
 * its own summary: `changes` says what is new, `test` is the short list of
 * things to try. The Developer screen shows these (Changelog and the
 * "What to test" tick-list), so nothing is typed in twice.
 */
export interface ReleaseNote {
  release: string;
  title: string;
  changes: string[];
  /** Short things to try on the phone. */
  test: string[];
}

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    release: '0.8.19',
    title: 'Customer page: one New job button',
    changes: ['The customer page no longer has a separate "Book a visit" button; it opened the same form as the green New job bar. Pick "Book a time" on the form to book ahead.', 'Warranty visit, Edit and Email share the row under the bar.'],
    test: ['Open a customer: the green New job bar is on top, with Warranty visit and Edit below.', 'Tap New job, pick Book a time: it saves and books as before.'],
  },
  {
    release: '0.8.12',
    title: 'Dispatch map: starts at your business, shows jobs that need you',
    changes: ['With nothing booked, the map opens on the business address from Odoo instead of the whole country.', 'New "Show needs you" button: jobs with no tech (? pins) and late jobs (! pins) show in red when they have an address.', 'A plain line under the map says when nothing is booked.'],
    test: ['Dispatch > Home > Map with no stops: the map is zoomed on the business, with a friendly line under it.', 'Tap Show needs you: Not assigned and Late jobs show as red pins and in the list.'],
  },
  {
    release: '0.8.11',
    title: 'Maintenance plans: renewals and visits on plain Odoo',
    changes: ['Follow-ups now lists plans about to end even when Odoo\'s agreements have no notes field (it showed none before).', 'A plan\'s visits are tied to its agreement by the plan name when Odoo\'s repeats have no agreement link, so Pause, Resume and Cancel plan also reach the plan\'s repeating visits.'],
    test: ['Customer > a plan ending within 60 days: it shows under Follow-ups as a renewal.', 'Cancel a plan: its repeating visit stops in Odoo.'],
  },
  {
    release: '0.8.8',
    title: 'Fixes found testing every role',
    changes: ['A warehouse-only or office-only login can now sign in (it no longer needs Field Service worker access).', 'Profile opens for people without HR rights (shows the public card).', 'A tech no longer gets another person\'s truck just because it is the only one.', 'Invoice and quote lists say plainly when your Odoo login cannot open them.'],
    test: ['Sign in as a Warehouse-only user: it works.', 'Tech: Settings > profile opens.', 'Tech with no truck of their own: Truck stock asks them to pick one.'],
  },
  {
    release: '0.7.17',
    title: 'New job opens on the right choice',
    changes: ['From the Jobs tab, New job starts on Book a time. From Home, it starts on Now, I\'m here. A customer\'s Book a visit still starts on Book a time.'],
    test: ['Jobs tab > New job: Book a time is picked.', 'Home > Book a visit: Now, I\'m here is picked.'],
  },
  {
    release: '0.7.16',
    title: 'Book a visit opens the New job form',
    changes: ['Book a visit (Home and customer page) now opens the same form as New job, with Book a time already picked. Pick a time and a tech on the next screen.'],
    test: ['Tap Book a visit on Home: you get the New job form with "Save and book".', 'On a customer, tap Book a visit: their name and address are filled in.'],
  },
  {
    release: '0.7.15',
    title: 'Setup check: Manage Equipments and Manage Tags',
    changes: ['Setup check now looks at the Field Service switches Manage Equipments and Manage Tags, which hide the equipment and job-tag screens in Odoo while off. An Odoo administrator gets a Fix button that shows what it will do, then turns the switch on only after a tap. Nothing is installed and no old data is sent.'],
    test: ['Tools > Setup check as admin: a Manage Equipments or Manage Tags row shows Fix when off; tap, read the plan, confirm. Run Setup check again: the row is OK.'],
  },
  {
    release: '0.7.12',
    title: 'Ready for a tech clears and loads',
    changes: ['Warehouse Home reads its cards again when the counts change, so a part you already handed to a truck no longer stays under Do now. With one truck, the card just says Hand to that truck instead of showing a truck button that looks like a choice. Ready for a tech no longer reloads in a loop while Odoo is still answering, checks the hand-over notes together, and shows a clear message if Odoo refuses.'],
    test: ['Hand a part to a truck, go back to Home: the card is gone. Warehouse > Ready for a tech opens with the list, or says why it could not.'],
  },
  {
    release: '0.7.11',
    title: 'Hand to truck works when Odoo hides Internal Transfers',
    changes: ['Odoo hides the Internal Transfers operation type until Storage Locations is on, so Warehouse > Hand to truck said "Odoo has no internal transfer operation type". The app now finds a hidden one and uses it. Setup check has a new Internal transfers row with a Fix that shows it.'],
    test: ['Warehouse > Ready for a tech > Hand to truck: it moves the part with no error. Setup check > Internal transfers shows OK or a Fix.'],
  },
  {
    release: '0.7.10',
    title: 'Truck found by the vehicle link',
    changes: ['If your Odoo vehicle (with you as driver) has a Stock location set by the FS Crew add-on, Truck stock uses that location. If not, it finds your truck by name like before.'],
    test: ['In Odoo, set your vehicle driver and Stock location, then open Truck stock: it uses that location. Clear it: it falls back to "Truck - <your name>".'],
  },
  {
    release: '0.7.9',
    title: 'Truck stock fix names the truck after you',
    changes: ['The Setup check Truck stock Fix now makes "Truck - <your name>" (from your Odoo profile) instead of "Truck 1", so the app finds your truck by itself.'],
    test: ['Setup check as the Odoo admin with no truck: Fix on Truck stock lists "Truck - <your name>".'],
  },
  {
    release: '0.7.8',
    title: 'Fix buttons on the Setup check',
    changes: [
      'Setup check rows the app can fix safely now have a Fix button (Odoo administrators only). It shows exactly what it will write, asks first, then checks again.',
      'Fixes: tick Is a FS Worker on your own contact, turn on Discounts and Pricelists, make three empty Opener Good/Better/Best quotation templates, make a Truck 1 stock location, set the Completed stage required fields (Worker, Location, Actual Start, Actual End).',
      'Setup check now asks Odoo about the FS Crew add-on again each time, so a stale "not turned on" answer cannot show.',
    ],
    test: ['Tools > Setup check as the Odoo admin: tap Fix on one row, read the list, press Do it, see the row turn green.', 'Sign in as a tech: no Fix buttons show.'],
  },
  {
    release: '0.6.69',
    title: 'Today is now Home',
    changes: ['The Week / Today / Map switch on the Home screen now says Week / Home / Map. Nothing else changed.'],
    test: ['Open Home: does the switch read Week, Home, Map? Does Home still show today\'s visits?'],
  },
  {
    release: '0.6.68',
    title: 'Wrap up the day is gone',
    changes: ['Removed the Wrap up the day button (Home, Week and Tools) and its screen. Nothing else changed: payments in the owner overview and truck stock work as before.'],
    test: ['Home, Week and Tools: is the Wrap up the day button gone? Do the other buttons still work?'],
  },
  {
    release: '0.6.66',
    title: 'Office: no Setup tab',
    changes: ['Office now has three tabs: Money, People and Customers. The Setup tab held only Terms and Conditions, which is still edited under Management > Your business.'],
    test: ['Open Office: are there three tabs? Management > Your business: is Terms and Conditions on quotes still there?'],
  },
  {
    release: '0.6.63',
    title: 'More and Tools show only what each role uses',
    changes: [
      'Sales-only: More now holds the Sales area, Follow-ups, Request parts, Price book and Schedule. The field tools, Truck stock, Time and miles and Wrap up the day are gone.',
      'Owner: Tools keeps just the field and day tools. Business numbers, the price book and departments are not repeated there, since Money, Areas and Manage have them.',
      'Warehouse or Purchasing only: Tools keeps Warehouse, Purchasing, Truck stock, Time and miles and Price book, and drops the field tools, Follow-ups, Schedule and Wrap up the day.',
    ],
    test: ['Developer > Look as Sales: open More. Only Sales, Follow-ups, Request parts, Price book and Schedule show.', 'Owner: open Tools from Areas. No Business or Departments lists.', 'Look as Warehouse: open More. Only the shop tools show.'],
  },
  {
    release: '0.6.60',
    title: 'Request parts starts from your open jobs',
    changes: ['Request parts now opens with a list of the open jobs, any job that is not closed, so you pick the job the parts are for instead of searching a customer. Picking a job fills in its customer and names the job in the request to the buyer. The list has a search box on top, and "Not for a job? Search customers" is still there.'],
    test: ['Request parts: do you see the open jobs right away? Pick one: does the customer fill in? Send: does the buyer\'s request mention the job?', 'Search open jobs by customer or address.'],
  },
  {
    release: '0.6.59',
    title: 'Fix: stuck on Opening at 100%',
    changes: ['People with more than one role were left on the Opening screen at 100% instead of reaching the role screen. The jump to the role screen now happens from the Opening screen itself, and a test opens the whole app to check it.'],
    test: ['Close and reopen the app: do you land on the role screen after the Opening screen, with nothing stuck at 100%?'],
  },
  {
    release: '0.6.58',
    title: 'The logo is the loading bar',
    changes: ['The Opening screen now shows the Johnsons logo as the loading bar: its four door bars at the start, then one lifts away at each step (25%, 50%, 75%) until only the roof and star are left at 100% and the app opens. It is drawn in the app, so it adds nothing to the start time. If Odoo is slow it still gives up after 6 seconds and opens.'],
    test: ['Close and reopen the app: do the door bars on the logo lift away as it loads, with only the roof and star left at 100%? Does it still feel quick?'],
  },
  {
    release: '0.6.57',
    title: 'Role counts show at once',
    changes: ['The red counts on the role bubbles are now saved on the phone and shown the moment the app opens, then refreshed from Odoo in the background (like the roles).'],
    test: ['Close and reopen the app: do the red numbers on the role screen appear right away, with no blank moment?'],
  },
  {
    release: '0.6.56',
    title: 'Red counts on the role bubbles',
    changes: ['Each role bubble on the role screen (and in the round role button\'s sheet) now shows a red count of what needs a look in that role: unassigned or late jobs for Dispatch, invoices and complaints for Office, quiet quotes and follow-ups for Sales, orders and receipts for Warehouse, parts ready for Tech, and everything for Owner. The numbers refresh every few minutes in the background.'],
    test: ['Open the app: do the bubbles show red numbers that match what you see inside each role?', 'A role with nothing waiting should show no number.'],
  },
  {
    release: '0.6.55',
    title: 'Role screen first, quicker start',
    changes: [
      'Anyone with more than one role now sees the role screen first on every launch, with their last role as the big button. One role goes straight in.',
      'The app no longer flashes the Home screen while it works out your roles. It shows a short "Opening" screen instead.',
      'Roles are read from the phone first and refreshed from Odoo in the background, so the start is quicker.',
    ],
    test: ['Close and reopen the app: do you see the role screen first (if you have 2+ roles)?', 'Does it appear fast, with no Home flash?', 'Pick a role: does it open that role\'s look and bar?'],
  },
  {
    release: '0.6.54',
    title: 'Tech and Dispatcher can be combined',
    changes: [
      'Tech is now its own Odoo group ("Johnsons: Tech"), separate from Dispatcher, so one person can be both. The first time an admin turns Tech on in Management > Team roles, the app makes the group in Odoo. Turning Tech on also gives Odoo\'s Field Service User, which field work needs.',
      'Someone who is only a tech, with no other role, still counts as Tech. A tech who also has another role (for example sells) needs Tech turned on once in Team roles to show the Tech button.',
    ],
    test: ['Team roles (as an Odoo admin): turn on Tech and Dispatcher for one person. Does that person get both buttons on the role screen?', 'Turn Tech off for a dispatcher: does Dispatch stay and Tech go?'],
  },
  {
    release: '0.6.53',
    title: 'A dispatcher is not a tech',
    changes: ['The role screen and the role button no longer offer Tech to dispatchers, even though Odoo gives them the Field Service User group. Tech shows for the owner, for someone with no other role, and for someone assigned Tech who is not a dispatcher.'],
    test: ['Developer > Look at the app as: Dispatcher + Office + Sales. Is Tech gone from the role button? Owner: still has Tech?'],
  },
  {
    release: '0.6.52',
    title: 'Tech is a real role; Buyer is part of Warehouse',
    changes: [
      'Management > Team roles now has a Tech toggle (Odoo\'s Field Service User group). Dispatchers and the owner are techs too, since Odoo gives them that. Someone with no role at all is still treated as a tech.',
      'The role screen and the round role button now list only roles the person has. Tech shows only when assigned (or for the owner).',
      'Buyer is gone from Team roles and Developer. Warehouse does all the buying; anyone who was a Buyer now shows as Warehouse, and turning Warehouse off takes the purchasing groups away with it.',
      'Checked how roles combine: with several roles you hold all of them, and each one you pick opens only its own pages and bar.',
    ],
    test: [
      'Management > Team roles: is there a Tech toggle and no Buyer? Turn Tech on for a test person: does Odoo keep it?',
      'Developer > Look at the app as: Dispatcher + Sales. Does the role screen show Tech, Dispatch and Sales (Odoo makes a dispatcher a tech)? Sales only: straight in?',
    ],
  },
  {
    release: '0.6.51',
    title: 'Switch roles without a restart',
    changes: [
      'Picking a role (start screen or the round role button) now changes the whole look, bar and layout at once. The app no longer restarts. The first launch applies your role the same way, so you no longer see the old look load first and then restart.',
      'Developer > Look at the app as: no longer needs to survive a restart, since there is none.',
    ],
    test: [
      'Tap the round role button and switch roles a few times: does the look, bar and Home change at once with no restart? Anything left in the old look (a card, a tab, a header)?',
      'Close and reopen the app: does it open straight in your role\'s look with no second load?',
      'Developer > tick two roles and hop between them.',
    ],
  },
  {
    release: '0.6.50',
    title: 'Groundwork for switching roles without a reload',
    changes: [
      'Behind the scenes only: every screen now builds its look from a live theme, so a later update can change roles instantly. Nothing should look or work differently, and switching roles still restarts the app for a second.',
    ],
    test: ['Click through Home, Jobs, Sales, Customers, Tools and a job in your role: does anything look different from before (spacing, colors, sizes)? Switch roles with the round button: does it still work?'],
  },
  {
    release: '0.6.49',
    title: 'Role start screen and role switching',
    changes: [
      'Someone with more than one role (the owner has them all) sees a start screen the first time: their main role as a big button and a bubble for each other role. After that the app opens in the last role, and a round role button at the top left of Home opens a sheet to hop to another one.',
      'Each role has its own look and bottom bar (Tech uses the Field theme, Warehouse also covers buying). Switching restarts the app for about a second to repaint. One role means no start screen and no button.',
      'The theme picker is gone from Settings; the look follows your role. Light, dark and the color choice stay. A theme you picked by hand before is replaced by your role\'s.',
      'Developer > Look at the app as: tap several roles to test someone with more than one. The role screen and role button then work as they do for that person, and the test view survives the role switch restart.',
    ],
    test: [
      'Developer > Look at the app as: tick Dispatcher and Sales. Does the role screen show Dispatch, Sales and Tech? Tap Sales: does it restart in the Sales look and bar?',
      'Tap the round role button at top left: do the bubbles show and does switching to Dispatch change the look and bar? Is "Viewing as Dispatcher + Sales" still showing after?',
      'Tick only Dispatcher: no role button and no start screen? Settings: no theme list?',
    ],
  },
  {
    release: '0.6.48',
    title: 'Each role starts in its own theme',
    changes: ['The first time the app knows your role it switches to that role\'s theme (Owner, Dispatch, Office, Sales or Warehouse) and restarts once. With several roles: owner, then dispatcher, office, sales, warehouse or buyer. Technicians and anyone who already picked a theme are left as they are. Pick any other theme in Settings and it is kept.'],
    test: ['Sign in as an Office person with no theme picked: does it open in the Office theme after one restart? Pick Classic in Settings, restart: does it stay Classic?'],
  },
  {
    release: '0.6.47',
    title: 'Office More: no field or truck tools',
    changes: ['The More tab for an Office-only person now shows only Office, Follow-ups, Price book and Time and miles. The spring, door weight, diagnose and manuals tools, Truck stock, Schedule and "Wrap up the day" are gone from it.'],
    test: ['Look as Office > More: are the field and truck groups gone? Does Office still open from there?'],
  },
  {
    release: '0.6.46',
    title: 'Warehouse theme: shop Home, one Orders list, stock table, Ready for a tech',
    changes: [
      'New Warehouse theme (Settings > Theme): amber, big buttons. Home lists what to do at the shop: receive, hand job parts to a tech, order what is under minimum, count trucks that are due.',
      'The Warehouse role now opens everything inventory and also ordering, purchase orders (confirm and email) and receiving. Team roles gives Odoo Purchase User with Warehouse manager. Cost, prices and pricelists stay with Buyer or the owner.',
      'Warehouse > Stock: every part with the shop and each truck side by side (red is under minimum). Tap a part for stock, what is on order, what jobs used, and Count, Move or Order.',
      'Warehouse > Ready for a tech: received job orders waiting at the warehouse, with a button that moves the parts onto the tech\'s truck in Odoo. The tech\'s Got it does not move them twice.',
      'Warehouse > Orders puts To order, Purchase orders and Receive on one screen.',
    ],
    test: [
      'Sign in as a warehouse manager: Tools shows Warehouse and Purchasing. Open Warehouse > Orders: To order, Purchase orders and Receive are chips on one screen.',
      'Settings > Theme > Warehouse, restart: Home shows the three count tiles and the Do now cards.',
      'Warehouse > Stock: red numbers are under minimum, tap a part to see its page.',
      'Receive a job order, then Warehouse > Ready for a tech: Hand to the truck. Does the tech\'s job show it without moving it a second time?',
    ],
  },
  {
    release: '0.6.45',
    title: 'Owner app: money board, Areas and Manage',
    changes: [
      'The owner now gets their own bar: Home, Jobs, Money, Areas and Manage. Everything else is still one tap away (Customers, Sales, Tools and every area), so the owner can do it all.',
      'Home is a money board: collected this month against last month, what you are owed and how much is over 30 days, the last 7 days, and one Needs your OK list (parts that cost more than the price book, plus every red number from every area). Today and your crew sit under it.',
      'Money shows collected this week and month, what is owed by age, quotes out, and who to chase, with a link to every money page.',
      'Areas has a tile for Dispatch, Office, Sales, Warehouse and Purchasing with a color light and its key number, then Customers, Follow-ups, Schedule, Truck stock and Tools.',
      'Manage has the approvals (cost changes) and all the setup: Management, price book, business numbers, scorecard, setup check, team and settings.',
      'The Owner theme is now warm cream with gold in light mode and charcoal with gold numbers in dark mode, under the Johnsons green header.',
      'Not in yet: approvals for stock count differences and time sheets. Odoo has no approval step for them to read, so the app does not pretend. Pay and commission shows as Later.',
    ],
    test: [
      'Sign in as the owner: the bar is Home, Jobs, Money, Areas, Manage. Look as a tech (Developer) still shows the short tech bar.',
      'Home: the month number, what you owe, the 7-day bars and the Needs your OK list show real Odoo numbers. Tap Review on a cost increase: Purchasing opens.',
      'Areas: tap each tile (Dispatch, Office, Sales, Warehouse, Purchasing) and Customers and Tools under Also here. The bar keeps Areas lit.',
      'Manage: open Management, price book, business numbers and settings.',
      'Settings, pick the Owner theme, restart. Try light and dark.',
    ],
  },
  {
    release: '0.6.44',
    title: 'Office: money and people, and an office-only app',
    changes: [
      'Office now has four tabs: Money, People, Customers and Setup. Money opens on dollar tiles (Overdue, To invoice, Quotes out), a search box, a Do next list and the money lists with their dollars.',
      'Office lists are tight tables: one line per invoice or quote with the dollars and age, and a tap shows the buttons. Invoice lists have age chips (Current, 1-30, 31-60, 60+) with dollars, and a search box.',
      'People tab: who is clocked in now, hours this week for each person, and a Time sheets page with each day. It reads Odoo Attendances; nothing here changes Odoo.',
      'A person whose only role is Office gets an office bar: Home, Office, Customers and More. Home is the money board read from Odoo. The Office theme Home shows the same board for anyone with Office access.',
    ],
    test: [
      'Look as Office (Developer): are the bar tabs Home, Office, Customers, More?',
      'Office > Money: do the three dollar tiles match Odoo? Type a customer name in the search box.',
      'Office > Money lists > Unpaid invoices: tap an age chip, tap a row, then Record payment (nothing saves until the second press).',
      'Office > People: are the people clocked in right? Open Time sheets and check one person\'s days against Odoo.',
    ],
  },
  {
    release: '0.6.43',
    title: 'Dispatcher More: a way back',
    changes: ['Pages opened from the dispatcher More tab (Waiting to be booked, Follow-ups, Who\'s working, Time off, Truck parts alerts) now have a "‹ More" button at the top, so you can go back to the list.'],
    test: ['Look as Dispatcher > More > Waiting to be booked: does "‹ More" take you back to the list?'],
  },
  {
    release: '0.6.42',
    title: 'Sales theme and a sales-only app',
    changes: [
      'A new Sales theme in Settings: square, compact and indigo, with desk tables that put the dollars and the age of each row up front.',
      'A person whose only role is Sales now gets a sales bar: Home, Quotes, Invoices, Customers and More. Home shows open quote dollars, how many went quiet and what was won this month, with New job and Request parts buttons and the quotes to chase.',
      'Quotes has Quiet, Open, Won and Lost tables. Invoices has Unpaid and Overdue tables. Tap a row for its buttons: Call, Text, Email again, Mark lost, Record payment. Every change in Odoo still waits for a second press.',
      'Request parts: pick the customer, the parts and how many, when they are needed and a note. It is saved in Odoo as a to-do on the customer. Nothing is ordered from there.',
      'Purchasing has a new Parts requests page where the buyer sees what sales asked for and taps Mark ordered once they have ordered it.',
    ],
    test: [
      'Settings, pick the Sales theme, restart: the Sales area pages (quiet and open quotes) turn into tables.',
      'Look as sales (Developer): the bar is Home, Quotes, Invoices, Customers, More.',
      'Home: tap New job, then Request parts, and send a request for one part.',
      'Purchasing as the buyer: Parts requests shows it; Mark ordered completes the to-do in Odoo.',
      'Quotes, tap a row: Mark lost asks for a reason first. Invoices, Record payment shows its panel first.',
    ],
  },
  {
    release: '0.6.41',
    title: 'Dispatcher-only app',
    changes: [
      'A person whose only role is Dispatcher now gets a dispatcher bar: Today, Jobs, Needs you, Week and More. No Sales, Customers or field tools.',
      'Today opens on the map with four counts across the top (not assigned, late, no time, double booked). Tap one to open Needs you.',
      'Jobs opens on the team board, with Not assigned and Upcoming one tap away.',
      'Needs you puts late, not assigned, double booked and no time jobs on one page, most urgent first. Week shows every tech for 7 days.',
      'More keeps only dispatcher items: Waiting to be booked, Follow-ups, Who\'s working, Time off, Truck parts alerts, and Time and miles.',
      'Owners, office, sales, warehouse and buyers and techs keep the bars they had.',
    ],
    test: ['Developer > Look at the app as Dispatcher: is the bar Today, Jobs, Needs you, Week, More?', 'Tap a red count on Today: does Needs you open?', 'Open Jobs: is it the team board? Open More: only dispatcher rows?', 'Look as Owner: is the usual bar back, with no Needs you or Week tab?'],
  },
  {
    release: '0.6.25',
    title: 'Fix blank Tools page after switching role',
    changes: ['Tools (and the other scrolling pages) could show blank after Look at the app as changed to a role with a shorter page, because the old scroll position was past the end. The page now returns to the end of its content, and to the top when the role changes.'],
    test: ['Developer > Look at the app as Owner, open Tools and scroll down, then switch to Tech and open Tools: do the tiles show at the top?'],
  },
  {
    release: '0.6.24',
    title: 'Field theme: job order, bigger Call and Go, fuller Week',
    changes: ['Field Jobs: days now run Today, then the days ahead, then No date, then Overdue days at the bottom (marked Overdue). Jobs with no date no longer leave an empty time column.', 'Field Customers: Call and Go are big side-by-side buttons under each customer instead of small stacked pills.', 'Field Home > Week: shows the rest of the week under the picked day, and the owed total matches the Sales page.', 'Field Home > Today: a started job shows its Odoo number and start time, so two jobs for the same customer can be told apart.'],
    test: ['Field theme, Jobs: is Today first and No date after the days ahead? Is Overdue last?', 'Customers: are Call and Go easy to hit with a thumb?', 'Home > Week: does the page show the rest of the week?'],
  },
  {
    release: '0.6.23',
    title: 'Dispatch Jobs lanes readable, Customers owed from Odoo',
    changes: ['Dispatch Jobs: the hour numbers now line up with the lane, each visit block shows its time and customer name instead of a cut-off "F…", and Not assigned shows 2 jobs with Show all instead of filling the screen.', 'Customers (Dispatch and Office): money owed now comes from Odoo\'s unpaid invoices, so it matches the customer page. Customers with no jobs show blank cells and a dimmer name instead of 0 and a dash.'],
    test: ['Dispatch theme, Jobs > Team: are the hours lined up and can you read each visit?', 'Customers: does each Owes amount match the amount on that customer\'s page?'],
  },
  {
    release: '0.6.22',
    title: 'Owner Sales: Call, Text and Take payment on each row',
    changes: ['Owner Sales: each unpaid invoice in the To collect list has Call and Text buttons (the customer\'s phone comes from Odoo) and a Take payment button that opens the invoice, where you record the payment as before.'],
    test: ['Settings > Theme > Owner (Restart), open Sales: tap Call and Text on a row. Tap Take payment: does the invoice open with the payment options?'],
  },
  {
    release: '0.6.21',
    title: 'Dispatch Sales table: status column',
    changes: ['Dispatch Sales: the invoice table has a Status column with a colored dot, as in the mock-up, instead of the status in the customer text.'],
    test: ['Settings > Theme > Dispatch (Restart), open Sales: do you see No., Customer, Status and Amount columns?', 'Still not built: Call, Text and Mark paid buttons on each row of Owner Sales.'],
  },
  {
    release: '0.6.20',
    title: 'Owner theme: money dashboard on Home',
    changes: ['Owner Home: Owed to you and Collected this week up top, a bar chart of money collected the last 7 days, then Open jobs, Unpaid and Visits done. Crew today shows what each tech is on, from Odoo. Today\'s visits follow below.'],
    test: ['Settings > Theme > Owner (Restart): does Home look like the Owner mock-up? Do the bars match what you collected each day?', 'Crew today lists each tech with On job, Next (time) or Nothing booked, from their jobs in Odoo. It cannot tell who is driving.'],
  },
  {
    release: '0.6.19',
    title: 'Themes: Job detail layouts and the Field day timeline',
    changes: [
      'Job detail: Dispatch puts the visit and a Reassign button above the steps. Office and Owner show Quote, Paid and Owed above the steps with an Open invoice button. Map puts a big Go · Directions button on top. Field and Simple keep the steps first with the one big next action.',
      'Field Jobs: each job shows its start time in a column on the left, like a day plan.',
    ],
    test: [
      'Settings > Theme > Office (Restart), open a job: do you see Quote, Paid and Owed above the steps? Try Dispatch (Reassign) and Map (Go · Directions).',
      'Settings > Theme > Field (Restart), open Jobs: are times down the left side?',
    ],
  },
  {
    release: '0.6.18',
    title: 'Themes: Customers and Tools get their own layouts',
    changes: [
      'Customers: Field and Simple show big rows with Call and Go on each row. Dispatch and Office show a table (jobs, open, owes). Owner shows who owes you, biggest first, with a bar. Map lists customers nearest your next stop first, with the distance.',
      'Tools: Field and Simple show six big tiles. Dispatch and Office show a compact list. Owner shows business tools first. Map puts Spring calc and Parts and truck as two big buttons on top.',
    ],
    test: [
      'Settings > Theme, pick Field, tap Restart, open Customers and Tools. Then try Office, Owner and Map. Does each look like the mock-up you approved?',
      'In Map, Customers sorts by distance from your next stop today. With no stop today it shows A to Z.',
      'Not in this release: the small map strip on Map Customers, Job detail layouts, and the Field Jobs timeline.',
    ],
  },
  {
    release: '0.6.17',
    title: 'Dispatch theme: technician lanes on an hour axis',
    changes: ['Dispatch: Jobs opens on the Team board, and each technician\'s day is drawn as blocks on an hour axis (as in the mock-up) instead of a list of chips. Tap a block to move it or change its time.'],
    test: ['Settings > Theme > Dispatch (then Restart), open Jobs. Do you see an hour row with one lane per tech and a block per job? Tap a block.', 'Sales, Customers and Tools still need their themed layouts; tell me what you want to see there.'],
  },
  {
    release: '0.6.16',
    title: 'Themes: Home now matches the mock-ups',
    changes: [
      'Dispatch and Map: Home is the map, filling the screen. Under it a small sheet shows Stops, Drive and Unpaid, a slim row of days and the picked stop with a Go button. Tap the sheet to see the stop list.',
      'Field: Home is the next job card, today as a short list, a Needs you list of unpaid jobs, and the one big On my way button pinned at the bottom. The extra tiles and buttons are gone.',
    ],
    test: [
      'Settings > Theme > Dispatch (then Restart): Home should be mostly map. Tap a pin, then Go. Tap the bar under the map for the stop list.',
      'Settings > Theme > Field (then Restart): Home should show the next job, today, Needs you, and one big green button at the bottom. Does it match the mock-up you picked?',
      'Tell me which themes and screens still do not match (Jobs and Sales are not changed in this release).',
    ],
  },
  {
    release: '0.6.15',
    title: 'Themes: six complete looks, one pick',
    changes: [
      'Settings > Theme: one pick replaces Shape, Size and Colors. A theme sets how every screen is laid out, how big things are, the corners and the colors. Light and dark stay their own switch. Classic is the app as it was and stays the default.',
      'Field (technicians): next job and a big On my way button on Home, edge-marked rows, jobs grouped by day, comfortable size.',
      'Dispatch: opens on the map and the Team board, thin rows, square and tight.',
      'Office: an action inbox on Home (follow-ups and unpaid invoices), Jobs as a table, Sales shows unpaid by age. Square and tight.',
      'Owner: money first on Home (owed, collected this week), jobs grouped by status, Sales shows a to-collect list with the longest overdue first.',
      'Map: Home and Jobs start with the route map, Sales groups invoices by what is owed.',
      'Simple: big text, today in large rows with a Go button, a New job button, jobs as two-column tiles.',
      'Colors: Company brand from Odoo still tints any theme if you pick it. The old Shape and Size picks are gone; each theme sets its own.',
    ],
    test: [
      'Settings > Theme: tap Field, tap Restart, and look at Home, Jobs and Sales. Then try Dispatch, Office, Owner, Map and Simple the same way.',
      'In every theme: are rows easy to tap with a thumb, and is any text clipped or crowded? Tell me the theme and the screen.',
      'Home in Field: does On my way start the next visit like before? In Owner: do the money boxes look right?',
      'Jobs in Office (table), Owner (headings by status) and Simple (tiles): tap a job and check it opens.',
      'Sales in Office (by age), Owner (to collect) and Map (grouped): tap an invoice and check it opens.',
      'Dispatch: does Jobs open on Team and Home on the map?',
      'Dark mode in each theme.',
      'Pick Company brand colors with a theme: do the header and buttons use your Odoo color?',
      'Back to Classic: everything returns to how it was.',
    ],
  },
  {
    release: '0.6.11',
    title: 'Looks: shape, size and company colors',
    changes: [
      'Settings > Look: pick Round or Square corners, a size (Legacy, Comfortable, Compact, Tight) and Johnsons green or the company brand color from Odoo. Legacy round is the default, so nothing changes until you pick.',
      'Compact sizes make buttons 48, 44 or 40 px and text smaller so more fits on a screen. Square looks use sharp corners, firmer borders and no shadows.',
      'Company brand colors are checked for contrast and nudged lighter or darker so white text stays readable.',
      'Management > Your business > Logo: use the company logo from Odoo on PDF reports instead of the built-in Johnsons logo. Read-only from Odoo; nothing is written to it.',
    ],
    test: [
      'Settings > Look: pick Square + Compact, tap Restart, and look through Today, Jobs, a job, Customers and Sales for clipped or crowded text.',
      'Try Comfortable and Tight too: are buttons still easy to hit?',
      'Pick Company brand: do the header and buttons use your Odoo color and stay readable? (If Odoo has none, it stays Johnsons green.)',
      'Dark mode with each look.',
      'Signature pad and the inspection tiles in a compact size.',
      'Management > Your business > Logo: switch to Logo from Odoo, wait a few minutes, make an inspection report PDF and check the logo.',
      'Tap Back to the legacy look: everything returns to how it was.',
    ],
  },
  {
    release: '0.6.10',
    title: 'Switch Odoo database from the Developer screen',
    changes: [
      'Developer > Database shows which Odoo database the phone is attached to, and lets you switch to another (a test copy, or back to live).',
      'A colored NOT LIVE strip shows on every screen whenever the phone is on a database that is not the live one.',
      'Each database keeps its own copy of the phone data. Unsent work stays with its own database and is never sent to another.',
    ],
    test: [
      'Developer > Database: see the current database name.',
      'Type a wrong database name: it should say it could not sign in and change nothing.',
      'Switch to a test database: the app restarts and the NOT LIVE strip shows.',
      'Switch back to live: your jobs and anything not yet sent are still there.',
    ],
  },
  {
    release: '0.6.8',
    title: 'More testing tools on the Developer screen',
    changes: [
      'Look at the app as Owner, Dispatcher, Office, Sales, Warehouse, Buyer or Tech.',
      'What to test in this release: a tick-list, and a Problem button that shares the log.',
      'Changelog of the last releases, with what is new since you last looked.',
      'Weak signal test (slow or dropping Odoo calls) and Pretend time of day.',
      'Setup check lists each red row with how to fix it.',
    ],
    test: [
      'Developer > Look at the app as: pick Buyer, check only Purchasing shows; pick Tech, check owner areas hide; switch off.',
      'Developer > What to test: tick an item, leave and come back, it stays ticked.',
      'Tap Problem on an item: the share sheet opens with the log.',
      'Weak signal > Slow: pull to refresh Today, it waits about 5 seconds. Then Drops some: some calls fail and the app keeps working. Switch to Normal.',
      'Pretend time: set 07:00, check the weather line and Who is working use that hour. Switch it off.',
      'Setup check: a red row shows a plain sentence saying how to fix it.',
    ],
  },
  { release: '0.6.7', title: 'One back control on the area screens', changes: ['Management, Warehouse, Purchasing, Dispatch, Office, Sales and Owner overview each have one back control.'], test: ['Open each area and use Back: it goes to the page before.'] },
  { release: '0.6.6', title: 'Warehouse and Purchasing rows', changes: ['Rows show parts, who ordered, what for, amount and the next step.'], test: ['Open Warehouse and Purchasing: each row shows who, what for and the next step.'] },
  { release: '0.6.5', title: 'Pick a vendor when ordering a part', changes: ['On a ticket, ordering a part that has no vendor in Odoo lets you pick one.'], test: ['Order a part with no vendor from a ticket: a vendor picker appears.'] },
  { release: '0.6.4', title: 'Office pages, Terms and renewals', changes: ['Left-out Office pages added, Terms, sturdier renewals and not-seen.'], test: ['Open Office and each page in it.'] },
  { release: '0.6.3', title: 'Inspection tiles', changes: ['Inspection page shows tiles in three columns with a pop-up per item.'], test: ['Open an inspection and tap a tile.'] },
];

/** The release the phone is running, and the ones newer than `seen`. */
export function newerThan(seen: string | null, notes: ReleaseNote[] = RELEASE_NOTES): ReleaseNote[] {
  if (!seen) return [];
  const i = notes.findIndex((n) => n.release === seen);
  return i < 0 ? [] : notes.slice(0, i);
}
