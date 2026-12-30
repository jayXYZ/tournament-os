# Invite people to a private convention

A private convention opens for your organizing team and its badge holders.
Its invite link lets everyone else in to view it and register for a first
badge. [CONTEXT.md](../CONTEXT.md) defines the rules under **Invite Link**.

## Share the link

1. Open the convention's **Settings** and set its visibility to **Private**.
2. Under **Invite link**, choose **Create invite link**, then **Copy**.

You can prepare the link during setup. It starts working when you publish
the convention. Any Owner, Admin or Staff member of the organization can
manage it.

If the card says the public join address is not configured, set
`VITE_WEB_APP_ORIGIN` for the build (see [environment](environment.md)).

## What visitors can do

Anyone with the link can read the convention page, its remaining badge count
and its public and unlisted events without signing in. To see tickets and
prices and to register, they sign in and return to the same page. Free
tickets confirm immediately. Paid tickets go through checkout as usual. If the
convention [approves badges](convention-badge-approval.md), they send a
request instead and you decide it. The link does not skip approval, waive a
fee, extend a sale window or add capacity. The page
waits for sign-in to list tickets, but their names and prices are not secret
from anyone holding the link.

The link covers the convention only:

- A private event at the convention stays off its page and needs its own
  invite link.
- An event that requires a badge still requires one. Its page does not name
  the private convention until the player has a badge.
- `/join` and the QR scanner accept tournament codes only. Share the full
  convention link. The convention's six-character code does not open it.

Organizers can view the private convention at any time, but need the link to
register for their own first badge.

## Rotate or disable it

**Regenerate** replaces the link, and **Disable** removes it. Both ask for
confirmation and stop every earlier copy immediately, including on pages
already open. Creating a link after disabling one issues a new code.

Neither removes anyone. A player who has registered, requested a badge or
started a checkout keeps access through that badge, can still pay, and can
register again after cancelling. This also applies to a badge you remove. To
keep someone from registering again, turn on badge approval and
[reject their badge](convention-badge-approval.md#review-requests). They can
still open the page.

Making the convention public leaves its link live, so it works again if you
switch back to private. The card stays visible while a link exists so you
can disable it. Once the convention is completed or cancelled, a live link still
opens the page but registers nobody. You can disable it then, but not create
or regenerate one. Cancelling a convention you never published removes its
link.

Disable any link you no longer want before you
[archive the organization](organization-archive.md). Archiving ends access to
convention settings but leaves live links working.
