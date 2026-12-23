# Subscription status and token amounts

Subscription history distinguishes active, pending, paused, overdue, grace
period, and expired states. When a failed payment starts a configured grace
period, the status remains **Grace period** until the exact boundary
`overdue_since + grace_period`; at that boundary it becomes **Expired**.
Amounts group whole token units for readability while preserving exact
fractional token digits.
