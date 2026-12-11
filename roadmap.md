# Current work

- [x] Refresh family-member management, add/edit member, and saved-address add/edit pages visually; all existing state and action handlers verified unchanged, 3 address tests passed, and preview build OK. Signed-in visual checks unavailable on the user-managed backend.

- [x] Fix existing completed doctor consultation rating saves and move it to the last tile; remove the mistaken unused lab-rating addition. Verified 18 focused tests, desktop/phone sample appointment interaction, and clean preview build; real signed-in submission remains unavailable on the user-managed backend.

- [x] Refresh real remaining slot counts after bookings and whenever slot screens reopen; verified live Oly Labs capacity 3 / booked 1 / remaining 2, with 25 focused tests and a clean preview build.
- [x] Reduce Home-only slide painting, keep Home visible before the exit frame, and pause inactive Home animations; preserve other page animations and all Edge Functions (8 focused tests and preview build passed).
- [ ] Verify Home → page → Home frame pacing on a signed-in device (blocked: externally managed authentication provides no test session; isolated browser animation pause/resume checks passed).

- [x] Add BP/ECG accept → service-partner assignment → customer Yes/No → completion tracking without changing blood-test workflows.
- [ ] Apply BP/ECG Accept/Assign and completion synchronization in Partner Pro (blocked: separate project requires `PARTNER_BP_ECG_ASSIGNMENT_PROMPT.md`).

- [x] Add isolated, secure no-show cancellation with strike/comment and Call Partner UI; preserve Yes and existing Edge Functions.
- [x] Verify no-show UI tests and server authorization; provide Partner Pro receiver/sorting/flag integration prompt (authenticated end-to-end verification unavailable on externally managed Supabase).
- [ ] Apply no-show priority tiles and receiver in Partner Pro (blocked: separate project requires the supplied integration prompt).

- [x] Show a blocking progress state while support tickets are created.
- [x] Keep the Home address heading and full saved address synchronized after navigation and edits.
- [x] Add secure favorite partner labs, a real Profile Saved count, and a Saved Labs page.
- [x] Verify focused lint, TypeScript, tests, production build, and available browser states.
- [x] Replace the lab-test percentage charge with the Admin-managed flat platform fee across checkout and order creation.
- [x] Keep Explore Tests smooth with bounded list mounting and memory-only catalogue caching.
- [x] Enable the existing pull-to-refresh interaction on Home.
- [x] Split each lab profile into General Tests, Specialized Tests, and Health Packages using Partner metadata.
- [x] Prevent mixed General/Specialized carts and require common Partner-configured weekdays for Specialized tests.
- [x] Carry exact sample, preparation, fasting, and report information through test details and cart checkout.
- [x] Refresh Partner test tags on every lab-profile visit and recognize supported Specialized tag variants.
- [x] Calculate and display Partner-managed MRP collection fees once in checkout and verify them server-side.
- [ ] Update Partner Pro profile sync to send active `mrp_delivery_rules` as `delivery_fee_rules` (blocked: apply the supplied prompt in the separate Partner Pro project).
- [x] Split shared Blood Test, ECG, BP, and rescheduling availability into six two-hour collection windows while preserving legacy order tracking.
- [x] Display Partner slot capacity and atomically reject concurrent bookings when a two-hour window is full.
- [x] Route order rescheduling through the same server-side Partner capacity enforcement.
- [x] GitHub sync trigger note (no app change).
