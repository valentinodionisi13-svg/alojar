# Reversals (R-02)

Reversal scripts for the R-02 migrations. **They are never applied by any tool**: they exist so that a change can be undone with
a proven script. Each one was tested by `scripts/test-db.sh` (scenario "reversals"): it applies the migrations in order, then the
reversals in the opposite order, and compares a complete catalog snapshot (privileges of tables, columns, functions, sequences and
schemas, default privileges, triggers, function definitions and policies) with the state before each step.

Order, last applied first (the migrations go M1, M1b, M2, M3a, M3b, M2b): `R_M2b`, `R_M3b`, `R_M3a`, `R_M2`, `R_M1b`, `R_M1`. `R_M3b` goes before `R_M3a`. They
reverse M3b and M2b (decision D17, approved); they only apply if those were applied.

`R_M1` reopens the exposure R-02 closes: run it only with the owner's explicit authorization. If a legitimate screen fails with
"permission denied", the right fix is a new migration that grants the missing privilege, not a reversal.
