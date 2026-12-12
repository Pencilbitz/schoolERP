# 19 — Transport (Phase 8)

Greenfield: before `0120` there was no table, no page key and no route. The only
mentions of transport in the codebase were two comments in the fee module using
it as the example of a fee that is recurring **and** optional — which turned out
to be the most important sentence anyone had written about it.

---

## 1. The decision worth arguing about

A bus fare depends on how far a child travels, and this product already has a
complete billing machine: fee types, structures, instalments, concessions,
challans, receipts, refunds.

The tempting shortcut is a `fare` column on the stop, with transport raising its
own charges. That builds a **second billing path** — its own concessions, its
own instalments, its own rounding — and the two disagree within a term.

So a stop carries no money. It names a `fee_type`: the school creates
"Transport Zone A/B/C" as fee heads, prices them in the ordinary fee structure,
and each stop says which zone it is in.

> **Transport decides who pays which slab. Fees decides what a slab costs and
> how it is collected.** Neither reimplements the other.

## 2. The assignment is the missing half of `optional`

`FeeNature` has had `optional` since `0044`, and nothing in the product could
say **which children opted in** — there is no per-student opt-in table anywhere.

A transport assignment is exactly that statement: this child rides, from this
stop, in this direction, between these dates. It is why the assignment carries
dates rather than a flag: a flag cannot answer *"was this child on the bus in
September"* three months later, and that is the question a fee dispute turns on.

## 3. Shape

| Table | Notes |
|---|---|
| `transport_vehicles` | Fitness, insurance, permit and pollution as **dates**. "Valid" is a question about today, and a boolean answers it wrongly from the moment it is set. |
| `transport_drivers` | Hangs off `staff`. A driver is an employee; a second list of people goes stale the day somebody leaves. What `staff` lacks is the licence, so that is what this adds. |
| `transport_routes` | Bus, driver, attendant, and which way it runs. |
| `transport_stops` | `unique (route_id, sequence_no)` — two stops cannot share a place in the run. `fee_type_id` is the slab. |
| `transport_assignments` | One **live** assignment per child per direction (partial unique index on `ends_on is null`). Ended ones are history and may overlap freely. |
| `vw_transport_route_load` | Riders against capacity. `seats_free` is **null** when the bus has no capacity recorded — unknown and none-free are different answers, and only one should stop somebody saying yes. |

## 4. The page key had to be registered, not just used

`apply_tenant_rls('transport_vehicles', 'transport')` writes a policy asking
`can_access('transport', …)`, and `can_access` resolves a page key against
`role_permissions`. **A key nobody has heard of answers false for every role** —
so without registering it the module would have been visible to school
administrators (who short-circuit) and to nobody else, and would never have
appeared in the role editor for anyone to grant.

`0120` registers it in `iam.resources`, expands existing `role_permissions` into
`iam.role_grants`, and seeds the administrators' wildcard — the pattern `0091`
established for inventory and gives the full reasoning for. It is also added to
`PageKey` and `RESOURCE_FOR_PAGE` on the TypeScript side, and **G5 confirms both
engines agree on it** (26 keys mapped on both sides, tuples agree).

## 5. What is left

- ~~The route detail screen.~~ **Built.** `/transport/routes/[id]` had been
  linked from the routes list since it shipped and did not exist — a broken link
  in released code. It shows the stops in the order the bus makes them and who
  boards at each, because "who is waiting at Station Road at 7:20" is the
  question a transport in-charge and a driver both ask, and a flat list of forty
  children on a route answers neither.

  A stop with no fare slab is flagged rather than treated as an error: a school
  may add its stops before deciding its zones, but a stop nobody is billed for
  should be visible as one. Taking a child off a route **ends** the assignment
  rather than deleting it — the months they did ride are what a fee question is
  answered with. Children already riding both ways are left out of the picker,
  because `0120` refuses a second live assignment and offering the name would be
  offering an error.
- **Fee generation from an assignment.** Naming the slab is done; nothing yet
  turns "this child rides from a Zone B stop" into a charge on their ledger.
  That is the join with the fee module and should be designed with it rather
  than bolted on here.
- **Bus attendance and live tracking.** Not started, and not needed for the
  module to be useful.
