---
name: Primary versus research account
description: Account roles for preserving the established V16 system while testing new strategies separately.
---

The established FTMO account is the primary V16 account: its live strategy, knowledge base, learning history, trade history, and operating assumptions must remain the continuity baseline. A second authorised account is for isolated experiments with genuinely new strategies, not for replacing or silently changing the primary account.

**Why:** Moving the proven account to a new broker account would break the continuity the operator values and could mix experimental changes into the established system. The second account exists to protect the primary account from that risk.

**How to apply:** Do not switch the primary account as part of research. Keep V16 locked on the primary account; isolate experimental strategy parameters, trade labels, P&L, risk counters, positions, and audit history by research account before enabling new-account execution. Require explicit promotion approval before anything can affect primary V16.

The strategy-development loop is additive and reversible: preserve V16 as the champion baseline, test one candidate improvement at a time outside the live path, compare it against V16 using realistic costs and untouched data, and promote only a clearly beneficial change without weakening safety rails.

**Why:** Building the strongest long-term bot requires learning from other strategies without sacrificing the account, evidence, and controls already earned by V16. A promising component is not an improvement until it survives a fair comparison.

**How to apply:** Clone rather than edit live parameters, keep rejected ideas available for audit, require out-of-sample and robustness evidence, and make every promotion an explicit, reversible change with a recorded rationale.