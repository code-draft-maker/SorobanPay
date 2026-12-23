# Transaction review and payment history controls

The subscription confirmation dialog identifies the merchant, token, amount,
interval, and connected wallet as the transaction fee payer before opening the
wallet prompt. Payment history shows each active filter as a removable chip;
removing one chip clears only that filter, while **Clear all** resets the full
filter set. Transaction feedback uses the application reduced-motion hook and
the global `prefers-reduced-motion` CSS rules.
