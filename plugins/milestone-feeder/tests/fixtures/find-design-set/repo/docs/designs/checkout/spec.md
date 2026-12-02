Status: approved 2026-12-01
Brief: briefs/checkout.md

## Flows

Cart to payment: the shopper reviews the cart, changes a quantity and starts the payment step.

## Per-screen layout

Cart: a heading, one row per item with a quantity control, and the Checkout button below the rows.

## Required states

Cart: empty (the heading and a message), loading, error with a retry, and disabled (the Checkout button while a quantity saves).

## Affordances

| Screen | Platform | Control | Notes |
| --- | --- | --- | --- |
| Cart | Web | `Button` | Checkout, opens the payment step |
| Cart | Web | custom: Stepper, asked: "use a stepper for the quantity" | quantity of one row |

## Pattern to mirror

The list rows follow the account page rows.

## Gap resolutions

| Question | Resolution |
| --- | --- |
| Gift wrap | parked, needs input: should gift wrap show on the cart screen |
