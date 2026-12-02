## Summary

Adds the Checkout button and the quantity control to the cart screen so a shopper starts payment from the cart.

## Acceptance criteria

- [ ] The `Button` labelled Checkout opens the payment step.
- [ ] The Stepper changes the quantity of its row.
- [ ] An empty cart shows the message and no Checkout button.
- [ ] A failed save shows the error with a retry, and the Checkout button is disabled while a quantity saves.

## Design (recorded, consistent)

- Convention followed: `docs/designs/checkout/spec.md#Pattern to mirror`
- Config pointers: `docs/designs/checkout/spec.md#Affordances`, `docs/designs/checkout/screens/cart.html (<h1>Cart</h1>)`
- Platform source: none found: searched the fixture docs
- Controls: Web: `Button`
- Controls: Web: custom: Stepper, asked: "use a stepper for the quantity"

## Dependencies

- None
