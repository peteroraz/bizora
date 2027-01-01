# ADR-141: Cooperatives CO6, hand-overs from collectors and the treasurer

## Status

Accepted on 1 Jan 2027. It is next on the roadmap after CO5 (ADR-136) and penalties (ADR-137): "Collector to treasurer or bank; collector balances report. Confirmed by someone else; collector balance equals the ledger."

## Context

A collector who takes cash (ADR-136) holds it until they pass it on. The group's ledger (ADR-135) already had a posting rule for a confirmed hand-over, but nothing recorded one. So:
- a collector's money stayed "with collectors" for ever;
- nobody could see what each collector should still hold.

The treasurer's cash had the same problem: it also has to reach the bank.

## Decision

- **What a hand-over is.** `coop_handovers` (migration 0097) records one of:
  - a collector's own cash handed to the treasurer;
  - a collector's own cash paid into the group's bank account;
  - the treasurer's cash paid into the bank.

  The owner holds cash as the treasurer does (ADR-136), so the owner hands over the treasurer's cash. Chairmen, secretaries and auditors don't hand money over.
- **Who records it.** Whoever handed it over records it:
  - with the amount, the day, a reference and, optionally, a photo of the deposit slip (linked as evidence);
  - the id is made on the phone, so a hand-over kept with no network sends once, in the same outbox as contributions;
  - the same id reused for a different hand-over, or by someone else, is refused.
- **Never more than the records say you hold.** That is:
  - verified money,
  - plus contributions recorded as held there and not yet checked,
  - plus hand-overs coming in,
  - less hand-overs going out, not yet confirmed.

  The group's row is locked while checking, so two hand-overs at once can't both take the same money. An extra zero is caught at once.
- **Confirmed by someone else.** The owner, chairman or treasurer (`coop.verify`) confirms it against the counted cash or the bank app, or rejects it with a reason.
  - Nobody confirms their own, and the database refuses it too.
  - They are told when one is recorded; whoever recorded it is told of a rejection, without amounts (ADR-016).
  - Confirming and undoing ask "Confirm it's you" (ADR-126).
- **Only checked money moves.** Confirming posts the ledger's hand-over rule once: debit the treasurer's cash or the bank, credit the collector or the treasurer's cash. It is refused (`NOT_CHECKED_YET`) until what it comes from was checked: the contributions verified and the incoming hand-overs confirmed.
  - No place in the ledger ever holds less than nothing, so the five numbers never show a negative "with collectors".
  - A collector's balance in the ledger is exactly their verified cash less their confirmed hand-overs (tested).
- **Undoing.** As for contributions:
  - a reversal with a reason mirrors the ledger entry, and the record stays;
  - with two approvers for corrections in the rules, someone else completes it;
  - it is refused while the money has already moved on from where it went (the treasurer paid it into the bank): undo that one first.
- **Who holds the money.** The hand-overs page starts with a line for each collector, the treasurer's cash and the bank:
  - what they hold by the records;
  - under it: what was checked, still to check, coming in and going out.

  Former collectors stay listed while they still hold or held money. A collector sees only their own line and their own hand-overs; the other officers see everyone's.
- **On the group's page:**
  - **Hand over money** for collectors, the treasurer and the owner;
  - **Hand-overs to confirm: ₦…** for those who confirm, when any are waiting;
  - **Who holds the money** beside the contributions.

## Consequences

- At month end a collector who handed everything over shows ₦0 (the daily-collector test case in the plan's testing section).
- A treasurer who receives cash has to verify the contributions it came from before confirming the hand-over. That matches counting the cash against the records.
- Not done here:
  - hand-overs from the bank (withdrawals and payouts: CO7 and CO8);
  - a printable collector statement (CO11 reports);
  - stopping an officer being removed while they still hold money. Their line stays on the report until it is handed over.
