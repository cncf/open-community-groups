<!-- markdownlint-disable MD013 -->

# Group Dashboard Guide

Use the Group Dashboard to run your group day to day. This is where organizers
manage events, badges, team coordination, member communication, and sponsors.

If you are still selecting the right workspace, read
[Choose Your Dashboard](../getting-started/choose-dashboard.md).

Path: [/dashboard/group](/dashboard/group ':ignore')

**Sections:**

- [Group Dashboard Guide](#group-dashboard-guide)
  - [What This Dashboard Owns](#what-this-dashboard-owns)
  - [Access and Context](#access-and-context)
  - [Roles and Permissions](#roles-and-permissions)
  - [Settings: Group Identity](#settings-group-identity)
  - [Payments: Fiscal Sponsor Setup](#payments-fiscal-sponsor-setup)
  - [Team: Organizer Capacity](#team-organizer-capacity)
  - [Analytics: Delivery Health](#analytics-delivery-health)
  - [Members: Communication](#members-communication)
  - [Sponsors: Reusable Profiles](#sponsors-reusable-profiles)
  - [Events: Operations Hub](#events-operations-hub)
  - [Check-In: Event Day](#check-in-event-day)
  - [Co-hosts: Partner Events](#co-hosts-partner-events)
  - [Inbox: Questions from Users](#inbox-questions-from-users)
  - [Badges: Portable Recognition](#badges-portable-recognition)
  - [Refunds: Operational Queue](#refunds-operational-queue)
  - [Audit: Logs](#audit-logs)

## What This Dashboard Owns

The community dashboard sets shared structure. The group dashboard is where you
run the group.

Main areas:

- [Settings](/dashboard/group?tab=settings ':ignore'): group identity and public profile quality.
- [Team](/dashboard/group?tab=team ':ignore'): organizer membership and roles.
- [Analytics](/dashboard/group?tab=analytics ':ignore'): group-level growth trends.
- [Events](/dashboard/group?tab=events ':ignore'): full event lifecycle operations.
- [Check-In](/dashboard/group?tab=check-in ':ignore'): continuous attendee QR scanning and manual
  check-in fallback.
- [Co-hosts](/dashboard/group?tab=cohosts ':ignore'): invitations from other groups to co-host
  their events.
- [Inbox](/dashboard/group?tab=inbox ':ignore'): questions users send to the group from its event
  pages.
- `Badges`: a main-menu section below `Events` with full-width
  [Badges](/dashboard/group?tab=badges ':ignore'),
  [Artwork](/dashboard/group?tab=artwork ':ignore'), and
  [Awards](/dashboard/group?tab=awards ':ignore') tabs.
- [Refunds](/dashboard/group?tab=refunds ':ignore'): refund review, processing, and recovery work
  for groups with payments set up.
- [Members](/dashboard/group?tab=members ':ignore'): membership view and group-wide communication.
- [Sponsors](/dashboard/group?tab=sponsors ':ignore'): reusable sponsor records for event use.
- [Logs](/dashboard/group?tab=logs ':ignore'): read-only audit trail for group dashboard actions.

## Access and Context

To operate here, you need a logged-in session, group-team membership, and a selected community
and group. If the right community or group is not selected yet, some actions stay unavailable
until you pick them.

## Roles and Permissions

Group role permissions are fixed:

| Group role         | Group read | Check-in  | Events    | Inbox     | Members   | Settings  | Sponsors  | Team      |
| ------------------ | ---------- | --------- | --------- | --------- | --------- | --------- | --------- | --------- |
| `admin`            | Yes        | Write     | Write     | Write     | Write     | Write     | Write     | Write     |
| `check-in-manager` | Yes        | Write     | Read only | No access | Read only | Read only | Read only | Read only |
| `events-manager`   | Yes        | Write     | Write     | Write     | Read only | Read only | Read only | Read only |
| `viewer`           | Yes        | Read only | Read only | No access | Read only | Read only | Read only | Read only |

![Group roles](../screenshots/dashboard-group-members-list-roles.png)

Community roles interact with this dashboard too. Community `admin` and `groups-manager` also
have group write permissions inside that community, including the Inbox, while community `viewer`
remains read-only at group scope and has no Inbox access. In addition, communities can restrict group team management so that only the
community `admin` and `groups-manager` roles can add, update, or remove group team members.

Controls are disabled in the UI when your role does not allow an action, and OCG enforces the
same permissions on every operation.

![Community disabled form](../screenshots/dashboard-group-permissions-role.png)

## Settings: Group Identity

Use `Settings` to maintain the information people rely on before joining or attending.

You can manage:

- Name, category, and descriptions.
- Branding assets, with optional dark mode versions of the logo, banner and mobile banner.
- Location search and map coordinates.
- Optional pretty URL slug for public group links.
- Social links.
- Optional tags, photo gallery, and extra links.
- Optional UTM tracking values for event page views.

Enter social and additional links as absolute HTTP or HTTPS URLs. Other URL
schemes and protocol-relative URLs are rejected.

Category and region options in this form come from the defined community's
[Group Categories](/dashboard/community?tab=group-categories ':ignore') and
[Regions](/dashboard/community?tab=regions ':ignore') tabs.

Brand inheritance works as follows in this scope: if a group logo is not set, OCG falls back to
the community logo; if a group banner or mobile banner is not set, OCG falls back to the
community banner; and if a group Open Graph image is not set, group and event link previews fall
back to the community Open Graph image.

Dark mode versions follow the image they belong to. They are optional, previewed on a dark
background and follow the same size rules as their light image. Dark mode shows the dark mode
version of the image OCG picked: a group without its own logo or banner uses the community image
together with the community's dark mode version, while a group with its own image uses only its
own dark mode version and never the community's. Without a dark mode version, dark mode shows the
light image, and logos sit on a light background. Emails, link previews and calendar exports
always use the light images.

Pretty URL slugs are optional. When set, OCG uses the pretty slug in generated
group and event links, while the generated group slug continues to work.

Pretty URL slugs follow these rules:

- Use lowercase ASCII letters, numbers, and hyphens only.
- Start and end with a letter or number.
- Do not use consecutive hyphens.
- Use 50 characters or fewer.
- Use a value that is unique within the community and different from the
  generated slug.

Field requirements and limits are shown inline in the settings form while editing.

### Parent Groups and Subgroups

The `Parent group` section in `Settings` creates a single-level relationship between groups.
Use it when one group should appear under another group on the public site.

The relationship follows these rules:

- A parent must be active, in the same community, and not deleted.
- A parent cannot be a subgroup itself.
- A subgroup cannot have its own subgroups.
- A group with any non-deleted child link cannot be assigned a parent. The selector is disabled
  while those child links exist.
- Choosing a new parent requires settings write access on both this group and the selected parent.
- Clearing the parent only requires settings write access on this group.
- Saving other settings with an unchanged current parent is allowed, even if that parent later
  becomes inactive.

Inactive parents and inactive children are hidden from public relationship displays and merged
event lists, but the stored link is preserved so reactivation is reversible. Deleting a group clears
the parent/child links connected to that group.

### UTM Tracking

The `UTM tracking` section in `Settings` lets OCG attribute event page views to the
`utm_source`, `utm_medium`, and `utm_campaign` parameters of the links that bring visitors to
the group's events.

UTM tracking is opt-in. A view is only attributed when its link carries a source or a campaign
defined in this section, so define at least one source or campaign to start tracking:

- `Sources` lists the accepted `utm_source` values, such as `newsletter`.
- `Campaigns` lists the accepted `utm_campaign` values, such as `spring-launch`.
- `Additional mediums` lists accepted `utm_medium` values on top of the default mediums shown in
  the section: `affiliate`, `cpc`, `display`, `email`, `organic`, `qr`, `referral`, `sms`,
  `social`, and `video`.

Every UTM parameter in a link must be accepted. Views from links with an unknown source, campaign,
or medium, or without a defined source or campaign, are still counted as page views, but without
attribution. Links may omit the medium.

Attributed views are reported per event in the `Analytics` tab of the event editor (see
[Event Operations](event-operations.md#analytics)).

Each list holds up to 20 values. Values use 50 or fewer lowercase letters, numbers, dots,
hyphens, or underscores, cannot repeat within a list, and additional mediums cannot repeat a default
medium. Link values are matched case-insensitively. Changes apply to new views within a minute.

![Group settings area](../screenshots/dashboard-group-settings.png)

## Payments: Fiscal Sponsor Setup

Events sell admission through ticket types. Payment setup is unnecessary when
no paid tickets are configured (including events with only free tickets or no
ticket types yet). Positive pricing requires either server-side Stripe
configuration and a fiscal-sponsor connected account in `Settings`, or the
[external payments](#external-payments) opt-in described below.

To set up the group side, open [Settings](/dashboard/group?tab=settings ':ignore'), enter the
fiscal sponsor's legal name and Stripe connected account ID in the payments section, and save the
group settings. The legal name is shown to attendees as the seller on purchase and refund records.

OCG expects a Stripe connected account identifier in the `acct_...` format.
The dashboard does not create or onboard the Stripe account for you.
The fiscal sponsor owns Tax Rate definitions in that Stripe account. Event
organizers select compatible rates per event in the `Tickets` tab; group
settings do not copy or manage the definitions.

For the full Stripe-side setup, including connected-account onboarding and
payout details, follow [Payments Setup](payments-setup.md).

If the group leaves both fiscal sponsor fields blank, organizers can run events with
free ticket types. A ticket type with any positive current or future price
window makes the event paid-capable and requires the sponsor plus eligible
in-person or hybrid event, complete physical venue, and tax setup. Every paid
hybrid ticket includes physical admission; it may also include virtual access,
but cannot be virtual-only.

If the operator has allowlisted the group's country for
[external payments](#external-payments), the `Fiscal Sponsor` section shows a
notice instead of the account fields: a Stripe connected account cannot be
added or changed for that country. A fiscal sponsor that is already stored
keeps its fields, so its legal name can be edited or both fields left blank to
remove it; once removed it cannot be added again while the country stays
allowlisted.

If the deployment has no payment provider, the event editor still shows the
`Tickets` tab for free configuration. Positive prices remain unavailable unless
the group has opted into external payments, and group settings do not show a
Stripe fiscal-sponsor field.

Permission-wise, configuring the fiscal sponsor or the external payments toggle requires settings
write access, while creating paid events, marking external payments received, and
approving/rejecting refund requests require events write access.
Organizers with read access can still view attendee refund status in `Event -> Attendees`.

### External payments

Groups in countries that Stripe Connect does not serve can collect ticket
payments outside OCG when the operator has allowlisted the group's country.
When that is the case, `Settings` shows an `External payments` section below
the `Fiscal Sponsor` section with a `Legal Name` field and a
`Collect ticket payments outside this platform` checkbox. Enabling the checkbox
is an explicit, group-wide opt-in: every paid event in the group then requires
a payment URL instead of Stripe Connect readiness, even if a fiscal sponsor is
also configured.

`Legal Name` is the legal name of the organization that collects the external
payments. It is required while the checkbox is on, and the public event page
of every paid external event shows it in a notice as the legal entity
responsible for ticket sales and invoicing. Paid events on Stripe show the
fiscal sponsor's legal name in the same notice.

Rules:

- The group's country, taken from the location field in `Settings`, must be on
  the operator allowlist. When the group has no country or its country is not
  allowlisted, the checkbox is not offered unless it is already on, in which
  case it stays visible but locked, greyed out with a notice explaining why.
  The same applies when the operator has not configured external payments
  for the deployment at all.
- Saving `Settings` with the checkbox on and `Legal Name` blank is rejected.
  While the checkbox is on without a stored legal name, the group stays on the
  external rail but is not ready to collect: new external checkouts, paid
  invitations, approvals and waitlist offers are rejected, and saving or
  publishing any paid event fails until the legal name is saved. Paid events
  never fall back to a stored fiscal sponsor in this state. The `Legal Name`
  field stays editable, even when the group is no longer eligible, so the name
  can be added. Canceling and unpublishing events keep working.
- While the group's country is allowlisted, a Stripe connected account cannot
  be added or changed in the `Fiscal Sponsor` section, whether or not the
  checkbox is on. A fiscal sponsor stored before the country was allowlisted
  stays usable for paid events on Stripe (subject to its other prerequisites)
  until the checkbox is turned on, and it can be renamed or removed. Moving the
  group into an allowlisted country while keeping its sponsor is allowed.
- Changing the group country away from an allowlisted country while the
  checkbox stays on is rejected unless the same save turns it off.
- Turning it off is rejected while an upcoming published external paid event
  exists; cancel or unpublish those events first. Once off, new external sales
  stop immediately, and existing pending purchases can still be marked paid,
  canceled, or refunded. When the group is already ineligible because its
  country left the allowlist or the operator disabled external payments,
  turning it off is always allowed.
- Updating or publishing an event that still has an external payment URL is
  rejected while the group is ineligible. Clear the URL to move the event onto
  Stripe only after every pending external purchase has completed, expired, or
  been canceled. Open holds keep using the live event payment URL.
- Group country governs eligibility. Paid external events must also hold their
  venue in the group country: saving or publishing one with a venue elsewhere
  is rejected, and so is moving the group country (or turning the checkbox on)
  while an upcoming published external event has a venue outside the new
  country.

When the checkbox is on, the event `Tickets` tab asks for:

- A required absolute `http(s)` payment URL.
- Optional payment instructions shown to attendees as plain text.
- An optional payment window in hours; the form shows the operator default and
  maximum. The organizer-confirmation deadline is computed once when a hold is
  created and is the earliest of: hold creation plus the window (capped by the
  operator maximum), the registration close for public checkouts, and the
  event start. Invitation and approval claims are not capped by registration
  close.

Attendees who reserve a ticket receive an email with the payment page link,
their payment reference (the purchase ID), the instructions, and the
confirmation deadline. Holds longer than a day also get one reminder when the
deadline is 24 hours away. When a hold expires or the event is canceled or
unpublished, OCG emails them that the reservation was released and, for
cancellations and unpublishes, not to send payment.

The event `Tickets` tab does not offer a ticket-tax mode for external events:
OCG does not calculate tax, and ticket prices are treated as tax-inclusive.
Organizers remain responsible for tax, receipts, and returning money outside
OCG. Paid events still require in-person or hybrid plus a complete venue, and
that venue must be in the group country.

## Team: Organizer Capacity

`Team` supports invitation-driven organizer management with role updates for existing members.
The assignable roles are `admin`, `check-in-manager`, `events-manager`, and `viewer`.

One important protection applies: the last accepted group admin cannot be removed or demoted.
This protects continuity for critical event operations and approvals.

!> The last accepted group admin cannot be removed or demoted.
Add another accepted team member first, then retry.

When you add a group team member, OCG sends an invitation with a link to
[User Dashboard -> Invitations](/dashboard/user?tab=invitations ':ignore').

Invitation acceptance and dashboard visibility details are covered in
[User Dashboard Guide](user-dashboard.md).

![Group team area](../screenshots/dashboard-user-invitations.png)

## Analytics: Delivery Health

Group analytics focuses on operational output: members, events, attendees, and page views for
the group page and all event pages.

Each metric includes running totals and monthly trends, so it is easier to tell whether growth is
steady over time or mainly tied to isolated spikes.

A separate `Co-hosted events` section counts published events owned by other groups that this group
co-hosts with an approved invitation. Those events never count under `Events`. The section is shown
only when there is at least one such event.

The `Page views` section starts with total group and event page views, then breaks views down by
page type with daily charts for the last month.

Analytics are cached for up to an hour, so recent activity can take that long to appear.

For the traffic, registrations, ticket usage, audience, check-ins, and survey responses of a single
event, open the event's `Analytics` tab (see [Event Operations](event-operations.md#analytics)).

When the group has active subgroups, the analytics page shows an `Include subgroups` switch. Turning
it on recalculates every metric on the page across the group and its active subgroups. Member metrics
count unique people across the hierarchy, so someone who belongs to both the parent and a subgroup is
counted once. The switch is not saved; each fresh page load starts with subgroup data excluded.

![Group dashboard analytics](../screenshots/dashboard-group-analytics.png)

## Members: Communication

`Members` provides two practical capabilities: browsing the member list with join dates, and
sending plain-text email to all group members.

`Send email` reaches both group members and group team members who haven't turned off
`Group announcements` or muted the group. The email form includes a required `Subject`, defaults it to the group name, and
sends the message body as plain text.

![Group members area](../screenshots/dashboard-group-members.png)

## Sponsors: Reusable Profiles

Sponsors are managed once and reused across events, reducing repetitive event setup.
They can also be individually featured on the public group page.
Sponsor website links must be absolute HTTP or HTTPS URLs; other URL schemes
and protocol-relative URLs are rejected.

Typical flow:

1. Create sponsor records in [Sponsors](/dashboard/group?tab=sponsors ':ignore').
2. Mark the sponsors you want highlighted on the public group page.
3. Attach sponsors in event editing (`Contributors` tab).
4. Update sponsor details once to keep future events consistent.

![Group sponsors area](../screenshots/dashboard-group-sponsors.png)

## Events: Operations Hub

Most organizer time is spent in [Events](/dashboard/group?tab=events ':ignore'): creating drafts,
publishing, managing CFS, reviewing submissions, running attendance/check-in flows, and collecting
attendee feedback with surveys.
Group team members can also open it from `Events`, listed under `Group dashboard` in the top-right
user menu on desktop layouts.

The events list keeps an event in `Upcoming events` until its end time passes. When an event has no
end time, its start time is used instead. `Past events` contains events whose applicable time has
already passed.

![Group events area](../screenshots/dashboard-group-events.png)

Starting from [Add Event](/dashboard/group/events/add ':ignore') gives organizers a structured editor with
tabbed sections that map directly to delivery needs. The `Tickets` tab supports
free-only configuration without Stripe, paid configuration when the group is
payment-ready, and a read-only explanation when positive prices cannot be used.
It also contains event currency, ticket-tax mode, inclusive or exclusive tax
display, and the event-wide manual Stripe Tax Rate selector when that mode is
chosen.

Enrollment-aware event operations also include:

- A `Waitlist enabled` toggle in event details (available once at least one
  ticket type is configured).
- New events start without ticket types so organizers can publish an event page
  (for example, to open Call for Speakers) before finalizing pricing. Registration
  remains closed until at least one ticket type is added.
- Event capacity is the sum of ticket-type seat counts (or unset when no ticket
  types are configured). It is not edited separately.
- Waiting lists use each public tier's seat allocation.
- Ticket types can be `Public` or `Invitation only`. Private tiers never appear
  in public event responses.
- Optional `Registration Opens` and `Registration Closes` fields in `Date & Venue`.
  When configured, the window controls public registration, new invitation requests, starting ticket
  checkout, registration-question answers, and automatic waitlist promotion.
  Registration open and close dates cannot be after the event start, and close must be after open
  when both are set. If only an open date is set, registration closes at event start; if both fields
  are blank, no registration window is applied. Organizers can still accept pending invitation
  requests and reissue expired approval offers outside the window until the event is past or
  canceled; rejecting a request and inviting attendees manually still work. Active checkout holds
  may still complete checkout and required registration questions after the public window closes,
  until the hold expires.
- Separate `Attendees`, `Requests`, and `Waitlist` tabs inside the event editor, depending on event
  enrollment settings, with table search, sorting, and filters for day-of operations. Each tab
  lists one row per person. `Waitlist` shows a queued person's position or, for a person no longer
  queued, their newest waiting-list offer; `Requests` shows each requester's request with its
  newest approval offer. Lapsed waiting-list or approval outcomes (expired, declined, canceled)
  leave those tabs once the person is enrolled another way (organizer invitation, registration,
  purchase, new request, or queue entry); claimed offers and pending requests stay listed.
- Automatic reconciliation when attendance, checkout, refund, capacity, or
  offer state releases inventory.
- Waitlist recipients included in event cancellation notifications.

Approval event operations include:

- A `Require Invitation Approval` toggle in event details.
- Approval cannot be combined with waitlist, but it can be used with free or
  paid ticketing.
- Invitation requests appear in a separate `Requests` tab for organizer review. The tab defaults to
  pending requests and can be filtered to all, accepted, or rejected requests. Accept pending
  requests and reissue expired offers while the event is still active, including outside the
  public registration window. `View answers` shows registration answers submitted with a ticket
  request. An accepted request whose approval offer lapsed, or a rejected request, is no longer
  listed once the requester is enrolled another way; such rejected requests also leave the
  `Rejected` filter.
- A public ticket request keeps the requester-selected tier.
- A generic request for a fully private event requires the organizer
  to assign an invitation-only tier.
- Accepting a ticket request creates a time-limited offer if capacity and payment
  readiness allow it. The recipient claims the offer through the same checkout
  flow used by public tickets; zero-priced claims complete inside OCG.
- Rejecting a request records the decision without creating an attendee.

Organizer-created event invitations are managed from the event `Attendees` tab:

- Organizers with events write access can invite a registered platform user or enter an email
  address for someone who has not registered yet.
- For new invitees, email invitations should use the invitee's LF account primary email because LF
  SSO activates the placeholder by email. For existing users, select the registered platform user
  when possible; LF SSO identity reconciliation handles later LF email changes during login.
- Invitations require an active, currently priced public or
  invitation-only tier. A zero-priced private tier is the normal complimentary
  option.
- Invitations bypass public approval and registration windows, but never event
  capacity, tier capacity, or public-tier waiting-list priority.
- Pending invitations reserve capacity until their displayed deadline and can
  be canceled before claim. Organizer invitations and approval offers are bounded
  by a 24-hour claim window and event start before the event begins, or event
  end after it starts. Expired organizer invitations may be reissued when the
  recipient is still eligible.
- Declined, canceled, or expired offers release their reservation and trigger
  queue reconciliation. Declined or expired waiting-list recipients are not
  automatically requeued, and their offers cannot be manually reissued. `Invite`
  on a lapsed-offer row in `Waitlist` sends an organizer invitation, and the
  person is then managed from `Attendees`. `Invite` on a queued person sends an
  organizer invitation unless reconciliation first promotes them from the queue,
  in which case they receive a waiting-list offer and stay in `Waitlist`. A later
  invitation that ends does not restore the waiting-list row.

![Add event flow](../screenshots/dashboard-group-add-event.png)

For complete mechanics, continue to:

- [Event Operations](event-operations.md)

To understand how attendees experience the published result, see
[Public Site Guide](public-site.md).

## Check-In: Event Day

[Check-In](/dashboard/group?tab=check-in ':ignore') is the event-day workspace for scanning
attendee QR codes.

It lists published, scheduled, non-canceled events whose check-in window has not closed. Events in
progress come first, marked with an `In progress` badge, followed by upcoming events by start time.
The window closes when the event ends or, for an event without an end time, at the end of its start
day in the event timezone.

Scanning requires Check-in `Write` access (see [Roles and Permissions](#roles-and-permissions)):
group `admin`, `check-in-manager`, and `events-manager`, plus community `admin` and
`groups-manager`.

Select `Scan Attendee Codes` on an event card to open the scanner. It offers camera selection and a
`Mute sounds` toggle, plus a `Torch` toggle where the device supports it. Each scan shows the
attendee name and ticket, and tells a new check-in apart from one already made: a duplicate scan
shows `Already checked in` with the time of the original check-in (for example
`Already checked in · 6:42 PM`, with the date added when it was another day). The scanner then
resumes for the next attendee. The `Mute sounds` choice is remembered on the device.

On phones, open Check-In from the `Scan attendees` shortcut in the user menu or from the dashboard
menu. Switch community or group from the dashboard menu.

When a camera or QR code is unavailable, check attendees in manually: from
[Events](/dashboard/group?tab=events ':ignore'), open the event's `Attendees` tab (on wider screens,
or choose **Desktop version** from the user menu on a phone).

For complete mechanics, see [Event Operations](event-operations.md#attendees).

## Co-hosts: Partner Events

Other groups, including groups in other communities, can invite your group to co-host their events.
[Co-hosts](/dashboard/group?tab=cohosts ':ignore') lists every invitation your group received, newest
event date first, with its current status: `Pending`, `Approved`, `Rejected`, `Canceled`,
`Removed by organizer`, `Event canceled`, or `Event deleted`.

Responding requires settings write access, so group admins and community `admin` and
`groups-manager` roles can approve, reject, or cancel co-hosting, while other roles only see the
list. From each row's actions menu you can:

- `Approve` or `Reject` a pending invitation while the event is not published or canceled.
- `Cancel co-hosting` after approving, at any time, including on a published event.

Approving means:

- The event appears on your group page and credits your group on its page and cards.
- When it is published, your members are notified as if it were your own event.
- The owning group keeps managing and operating it, and your group gets no access to it.
- It is counted only under `Co-hosted events` in your analytics.
- You can cancel later, and the owning group's admins are notified.

Invitations, removals, and responses are emailed to the accepted, email-verified group `admin`
team members of the receiving group. Community roles can respond but do not receive these emails.
Invitations are always sent; responses and removals are skipped for admins who turned off
`Co-hosting updates` in their notification preferences.
For recurring series, each occurrence is a separate invitation that is approved on its own.

Public pages are cached, so co-hosting changes can take a few minutes to appear there.

## Inbox: Questions from Users

Signed-in users can contact the organizers from `Contact organizers` in the `About this event`
section of published event pages.
Each message starts a conversation with the group that owns the event; for co-hosted events the
owning group receives it, never the co-hosts. Conversations appear in
[Inbox](/dashboard/group?tab=inbox ':ignore'), newest activity first, and you can filter them by
status from the `Status` column header: `Open`, `Answered`, `Closed`, or `Spam`. Conversations
marked as spam only appear with the `Spam` filter.

Statuses follow the latest action:

- `Open`: the user wrote last, including when they write again after the conversation was closed,
  which reopens it.
- `Answered`: an organizer replied, including a reply to a closed conversation.
- `Closed`: an organizer closed the conversation. Closing an already closed conversation changes
  nothing.
- `Spam`: an organizer marked the conversation as spam. Neither side can write to it until it is
  unmarked.

The `Inbox` menu item shows the number of open conversations of the selected group. After you
reply, close, or mark a conversation as spam, `Back to inbox` refreshes that number.

Use `Mark as spam` for unwanted messages:

- The user keeps the conversation in their Inbox, sees that it was marked as spam, and can no
  longer write to it or start new conversations with the group. Their other conversations keep
  working.
- A user whose conversations were marked as spam by three different groups of the community can
  no longer contact any group of that community.
- `Not spam` unmarks the conversation and lifts the report. The conversation returns to `Answered`
  when an organizer wrote last, or `Open` otherwise.
- Marking or unmarking a conversation as spam sends no email.

Opening the Inbox, replying, closing, and marking conversations as spam require Inbox access:
group `admin` and `events-manager` roles, and community `admin` and `groups-manager` roles.
Messages are plain text of up to 5000 characters and cannot be edited or deleted.

Email notifications:

- When a user writes, the accepted, email-verified group team members with Inbox access receive
  the message by email, unless they turned off `Group inbox` in their notification preferences.
  Community roles can open the Inbox but are not emailed.
- The email names the group and its community and links to the conversation in the group
  dashboard Inbox. If you manage several groups, select the group named in the email; with
  another group selected, the dashboard shows the Inbox list with a warning and keeps the group
  selector available.
- When an organizer replies, the user receives the reply by email and in their own Inbox. Reply
  emails are always sent.
- Replies are always written in the dashboard; replying to an email does not reach the other side.

If a user deletes their account, the conversation stays in the Inbox under `Deleted user` and
becomes read-only. You can still close it.

## Badges: Portable Recognition

`Badges` is where groups create reusable badge definitions, manage artwork, and review active or
revoked award history. Badge management requires badges write access, so Group Admins and Events
Managers can use it while Viewers cannot.

Awards can come from several parts of the group dashboard. Event attendee and contributor actions
recognize confirmed attendees, hosts, and speakers, while accepted group team members can receive
group-level awards from their Team row menu.

For badge setup, eligibility rules, award flows, and revocation, follow the
[Group Badge Management](badges.md#group-badge-management) section of the Badges Guide.

## Refunds: Operational Queue

`Refunds` brings the selected group's attendee requests, automatic refunds, and
related provider processing into one operational view. It includes checkout-only
refunds that may not have a corresponding attendee row, as well as completed and
rejected history.

The tab remains available when the current payment setup is unavailable so
organizers can review historical refunds and recovery records. Restore the
payment provider and fiscal sponsor before retrying provider operations.

Use the views to focus the list:

- `Active` shows all unfinished refund work and is the default.
- `Needs attention` shows requests awaiting review, exhausted retries, and
  provider outcomes that require recovery.
- `Completed` shows refunded purchases and rejected requests.
- `All` shows the complete refund history.

You can search by attendee, event, or ticket and limit the list to one event.
Organizers with events write access can approve or reject pending requests and
retry exhausted non-terminal provider failures from the refund row. They can also queue a full
refund for a confirmed paid attendee by selecting `Cancel attendance and refund` in the event's
`Attendees` tab. Attendance remains active until provider confirmation or recorded manual
recovery, then OCG cancels it and reconciles the released capacity. Read-only
roles can inspect every state but cannot use those actions.

Badges marked with a small dot show details on hover, keyboard focus, click or tap; press Escape
to hide them.

Purchases collected outside OCG through [external payments](#external-payments)
carry an `External` badge in the refunds table. They never involve a payment
provider: approving such a request, or selecting `Cancel attendance and refund`
on the attendee, asks the organizer to confirm that the money was returned
outside OCG, then marks the purchase refunded and cancels the attendance
immediately. Retry and recovery actions do not apply to them.

The `Financial work needs attention` panel appears when automatic attempts for
an application-fee refund, tax fee correction, or credit note are exhausted.
An organizer with events write access can start another bounded retry cycle or
record work completed directly in Stripe. Recording that out-of-band completion
requires the Stripe object ID, a reference for the action taken, and a note
describing the evidence reviewed. OCG stores that evidence and adds the
completion to the audit log.

On narrower screens, the panel shows each row's event and operation together
with the amount instead of in separate columns. The `Needs retry` badge opens the last failure on hover, focus, click or tap.

Rejecting a request requires a reason. The modal identifies it as attendee-visible because the
same reason appears in the attendee's email, `My Events`, and the public event page. Approval notes
remain optional and are kept for organizer review.

When a provider outcome requires recovery, the refund row also offers
`Complete recovery`. Organizers with events write access can use it. Other
roles see the action disabled with an explanation of the requirement. After
arranging the attendee's refund outside OCG, the organizer records the
out-of-band refund reference and the evidence reviewed. OCG then completes any
pending local state, sends the completion notification when needed, and records
the recovery in the audit log.

The event `Attendees` tab shows refund status and the applicable request-review
and retry actions for attendees in that event. Recovery completion is available
only from the group-wide `Refunds` tab. Related application-fee and credit-note
recovery is also available only there. Both views address the underlying
purchase directly, so historical purchases and checkout-only refunds do not
depend on a current attendance row.

## Audit: Logs

`AUDIT -> Logs` is the last section in the left dashboard menu. It provides a read-only record of
group dashboard activity for the selected group.

Coverage in this view includes:

- Group settings updates, including payment recipient and external payments changes.
- Group team changes.
- Sponsor changes.
- Event lifecycle actions such as add, update, publish, unpublish, cancel, and delete.
- Event survey changes: add, update, mark ready, move to draft, close, reopen, and delete. Survey
  responses are never logged.
- Ticket offer cancellations, reissues, declines, and expirations, and ticket offers created from
  the waitlist.
- Badge definition and artwork changes, badge awards, and badge revocations.
- Check-ins, CFS submission reviews, and custom notification sends.
- Payment actions such as refund requests, approvals, rejections, recoveries, and external
  payments marked as received.
- Inbox replies, closed conversations, conversations marked or unmarked as spam, and
  conversations reopened by users.

Rows are ordered by newest first by default, and you can switch the ordering to oldest first. You
can filter by `Action`, `Actor`, and date range, and pagination keeps the active filters applied.
When an audit row has extra metadata, such as a role or notification subject, `Details` opens a
popover with it.

On narrower screens the popover also lists the columns hidden at that width (target, type and, in
community and group logs, the date).

For each entry, OCG shows the resource type plus the current resource name. If the resource no
longer exists, the audit entry still remains and falls back to the name recorded when the action
happened when available, or to the stored resource identifier.

This screen is group-dashboard focused, but some overlapping actions, such as `group_updated`,
can also appear in the community dashboard audit view when they match that dashboard's accepted
scope.
