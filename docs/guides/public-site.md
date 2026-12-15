<!-- markdownlint-disable MD013 -->

# Public Site Guide

The public site is where people discover communities, join groups, RSVP to
events, and, when enabled, submit talks to Call for Speakers. If you
are not sure where to start, this is the best place to begin.

If you prefer a faster task-oriented run-through first, use
[Quickstart](../getting-started/quickstart.md).

**Sections:**

- [Understand the Core Pages](#understand-the-core-pages)
- [Discover Quickly in Explore](#discover-quickly-in-explore)
- [Join Groups](#join-groups)
- [Get Tickets, RSVP, and Attend Events](#get-tickets-rsvp-and-attend-events)
- [Check In on Event Day](#check-in-on-event-day)
- [Answer Event Surveys](#answer-event-surveys)
- [Submit to Call for Speakers (CFS)](#submit-to-call-for-speakers-cfs)
- [Contact Organizers](#contact-organizers)
- [Use Stats for Platform Context](#use-stats-for-platform-context)
- [Choose Light or Dark Mode](#choose-light-or-dark-mode)
- [Recommended Member Flow](#recommended-member-flow)

## Understand the Core Pages

| Page           | Path                                                 | Why it matters                                                   |
| -------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| Home           | [/](/ ':ignore')                                     | Platform overview, featured communities, curated upcoming events |
| Explore        | [/explore](/explore ':ignore')                       | Search and filter events or groups with multiple views           |
| Stats          | [/stats](/stats ':ignore')                           | Platform-level growth and trend visibility                       |
| Community page | `/{community}`                                       | Community identity, activity, and top-level context              |
| Group page     | `/{community}/group/{group_slug}`                    | Membership entry point and group-specific event stream           |
| Event page     | `/{community}/group/{group_slug}/event/{event_slug}` | RSVP, schedule, CFS, and delivery details                        |

![Home page overview](../screenshots/home-page.png)

## Discover Quickly in Explore

[Explore](/explore ':ignore') is designed to help you move from
"too many options" to a confident choice.

For events, begin broad and narrow in this order: community, type, category,
and date range. Keeping this order avoids over-filtering too early. By default,
`List` leaves the date inputs blank and shows upcoming and in-progress events;
`From` and `To` are UTC dates, so set `From` or a past `To` date to include past
events, or switch to `Calendar` to view every event in the selected month.

?> Start with community, then add type, category, and date range only if you
need to narrow results further.

Explore gives you multiple view styles, and the available options depend on
what you are browsing: events offer `List` and `Calendar` views, while groups
offer `List` and `Map`. Phones narrower than 768px show the `List` view only.

As a quick guide, `List` helps when you want to scan titles, dates, and
descriptions quickly; `Calendar` helps when you are planning around time
conflicts and busy periods; and `Map` helps when place matters, like finding
nearby groups.

`Calendar` and `Map` show up to 1,000 results at once; when more match, a
notice tells you how many are shown so you can zoom in or refine your filters,
and hovering or focusing a result opens its details card.

![Explore events list](../screenshots/explore-events-list.png)

![Explore events calendar](../screenshots/explore-events-calendar.png)

![Explore groups map](../screenshots/explore-groups-map.png)

## Join Groups

Joining a group is how you stay connected to a community over time. Events
come and go, but groups are where ongoing participation happens.

On the group page, `Join group` adds you as a member. If you are logged out,
you are prompted to sign in with Linux Foundation SSO first, and the join
button may take a moment to update after the page loads. Once you join, OCG
sends a welcome message with a link back to the group page. If you later step
back, `Leave group` removes you from the group.

Some group pages also show hierarchy sections: `Parent group` links from a
subgroup back to its active parent, and `Subgroups` links from a parent group
to its active subgroups.

When a group has active subgroups, its group page event stream includes events from the group and
those active subgroups. This affects the next-event panel, upcoming events, past events, and the
`See all events` Explore links from that group page. Public member counts and Explore group search
do not aggregate subgroup data.

Group pages also list events the group co-hosts with other groups, including groups from other
communities, once the group approved the co-hosting. Those cards show `Hosted by` with the owning
group, and their links open the event under the owning group and community. Co-hosting by a
subgroup does not add the event to its parent's page, and the `See all events` Explore links only
cover events owned by the group and its subgroups.

Event pages and event cards credit approved co-hosts: the event page shows a `Co-hosted with`
section linking to each co-host group, and cards show a `Co-hosted with` line. Each event is
listed once elsewhere on the site, under the group that owns it.

![Group page and membership controls](../screenshots/group-page.png)

## Get Tickets, RSVP, and Attend Events

The event page is the best place to check event details, enrollment options,
logistics, links, and speaker-program status.

Events use admission tiers for attendee enrollment. When an event has one free
public tier, OCG keeps the experience simple and shows `Attend event`. Other
configurations use one of these states:

- `Registration not open` means the event has been published without any ticket
  types configured yet; registration opens once organizers add at least one
  ticket type.
- `Get free ticket` completes an intrinsically free ticket inside OCG.
- `Get ticket` opens public ticket selection and starts hosted checkout only
  when the final price is positive.
- `Open payment page` appears instead of hosted checkout when the organizer
  collects payment outside OCG. Your seat is held while you pay, and the page
  shows the organizer's payment link, instructions, the amount, your payment
  reference, and the deadline by which the organizer must confirm your payment.
  Include the reference with your payment. OCG also emails you these details
  and, when the payment window is longer than a day, a reminder 24 hours before
  the deadline. Your attendance stays pending until the organizer marks the
  payment received; if the deadline passes first, the seat is released, OCG
  emails you, and you should not send payment. Use `Cancel checkout` to release
  the hold yourself.
- `Request ticket` submits an approval request for a selectable public tier.
- `Tickets are available by invitation only` means public enrollment is not
  available.
- `Paid tickets temporarily unavailable` means the event has paid tickets but
  none can be selected right now, for example because no ticket price window
  is currently open, ticket tiers are disabled, or tickets are sold out
  without a waiting list.

On the public event page, `Capacity` and `Remaining` describe seats in active public ticket tiers
with a current price. Invitation-only seats are excluded. `Remaining` accounts for confirmed
purchases and unexpired admission offers and checkout holds; pending approval requests do not
reserve seats.

When any ticket tier has a positive price, a notice below the event date and location names the
legal entity responsible for ticket sales and invoicing: the group's fiscal sponsor for tickets
sold through OCG, or the organization collecting payments when the organizer collects payment
outside OCG.

Registration questions appear at the stage where the answers are needed:
before a direct checkout, with an approval request, or when an organizer or
waitlist offer is claimed. Only questions marked required must be answered.
Joining a ticket waiting list does not collect answers.

A few details shape event enrollment:

- The action may take a moment to update after the page loads.
- Public enrollment is available only before the event start time.
- If organizers configured a registration window, the event page shows when registration opens or
  closes. Attending, starting ticket checkout, ticket requests, waitlist joining, and
  registration-question answers are disabled outside that window. If you already have an active
  ticket hold, you can continue checkout and required registration questions until the hold expires.
- Canceling RSVP is immediate through `Cancel attendance`.
- Free ticket attendees can also cancel attendance immediately.
- Paid attendees request a refund instead of leaving directly.
- When an organizer rejects a refund request, the event page shows `Refund rejected` and the
  organizer's reason. If an older malformed rejection has no reason, the generic rejected state is
  still shown.
- After attendance is confirmed, OCG sends a confirmation message with a
  calendar file attached.
- If the event is virtual or hybrid and meeting access is configured,
  attendees can see `Join meeting` when the event is live.

![Event page and attendance actions](../screenshots/event-page.png)

When an event has a capacity limit, the button behavior depends on organizer settings:

- A full RSVP event can expose one event-level waiting list.
- Each sold-out public ticket tier can expose its own `Join waiting list`
  action.
- One user can join only one ticket-tier waiting list for the event.
- When the waitlist is enabled and already has people queued, the event page can show a public
  `(Waitlist: N)` count next to capacity.
- Logged-out visitors are asked to sign in before they can RSVP or join the waitlist.
- If you later leave the waitlist, that change is immediate.
- RSVP waitlist promotion confirms attendance or requests registration
  answers. Ticket waitlist promotion creates a time-limited offer that must be
  claimed from the user dashboard.
- Ticket offers show the assigned tier, displayed price, and exact deadline.
  The price is fixed on first claim, and later checkout retries keep that
  snapshot.
- Declining a ticket waitlist offer or letting it expire releases the seat and
  removes that queue position. You are not automatically rejoined.
- Organizer invitations can still be completed outside the public registration window.

For approval events, keep these points in mind:

- Pending requests do not reserve seats.
- Public ticket requests keep the selected tier; organizers cannot substitute
  another tier.
- Fully private generic requests require the organizer to assign an active
  invitation-only tier.
- `Request pending` means the request is waiting for review.
- `Request rejected` means organizers declined the request; resubmitting is not available.
- Accepted ticket requests create an offer rather than charging or registering
  the requester automatically.

![Event page and waitlist actions](../screenshots/event-page-waitlist.png)

!> Attendance must be confirmed before event-day check-in is available.

## Browse the Event Schedule

When an event has sessions, the event page lists them by day with their times,
speakers, and locations. Colored chips under a session title show the event
labels, such as tracks or topics, that organizers assigned to that session.

## Check In on Event Day

Open [User Dashboard -> Check-In](/dashboard/user?tab=check-in ':ignore') on
your phone and select the event. OCG displays your personal QR code with your
name and ticket details. Present that code to an organizer, who scans it to
record your arrival.

Only confirmed, current or upcoming events appear. Keep the code private: it
identifies your attendance and is intended to be scanned by event staff.

## Answer Event Surveys

After an event ends, its organizers can ask attendees for feedback with a
survey. Each survey is for confirmed attendees, or only for those who checked
in. You answer surveys from the `Surveys` section of your dashboard, which also
keeps the answers you gave to closed surveys, and the email OCG sends when a
survey opens links straight to it. For the full flow, see
[Surveys: Event Feedback](user-dashboard.md#surveys-event-feedback).

## Submit to Call for Speakers (CFS)

The CFS flow happens in two places:

1. Create reusable proposals in
   [User Dashboard -> Session proposals](
   /dashboard/user?tab=session-proposals ':ignore').
2. Submit those proposals from event pages where CFS is open.

This lets you reuse proposal content while keeping each event submission
separate, including status, reviewer feedback, labels, and outcomes.

Track progress in
[User Dashboard -> Submissions](/dashboard/user?tab=submissions ':ignore').

For full speaker workflow detail, continue with
[User Dashboard Guide](user-dashboard.md). For organizer-side review and event
lifecycle controls, see [Event Operations](event-operations.md).

![Event page CFS](../screenshots/event-page-cfs.png)

## Contact Organizers

Every event page has a `Contact organizers` button at the end of its `About this event` section.
It opens a form to send a plain-text question to the group that owns the event; for co-hosted
events the message always goes to the owning group.

- Sign in first. Visitors who are not signed in see a sign-in prompt that returns to the event.
- If you already have an open conversation with the group about the event, the form links to it
  instead, so you can continue it from your dashboard. Questions about another event of the group
  start a separate conversation.
- Group organizers see a note pointing to their group Inbox instead of the form.
- If the group marked one of your conversations as spam, or three groups of the community did,
  the form is replaced by a notice that you can no longer contact the group.
- You can start up to 3 conversations and send up to 10 follow-ups in any 24 hours, with up to
  5000 characters per message.

Replies arrive by email and in
[User Dashboard -> Inbox](/dashboard/user?tab=inbox ':ignore'). For the full conversation flow,
see [Inbox: Conversations with Organizers](user-dashboard.md#inbox-conversations-with-organizers).

## Use Stats for Platform Context

[Stats](/stats ':ignore') helps organizers and contributors understand
momentum at a glance: groups, members, events, and attendees over time.

![Stats page overview](../screenshots/stats-page.png)

## Choose Light or Dark Mode

The **Theme** row in the user menu lets anyone, logged in or not, pick **Light**, **Dark** or
**System**, which follows your device's appearance setting and is the default. For how the choice
is remembered and what it changes, see
[Can I Use Dark Mode?](../support/faq.md#can-i-use-dark-mode).

## Recommended Member Flow

1. Discover in [Explore](/explore ':ignore').
2. Join one or more groups.
3. RSVP to events.
4. Present your personal dashboard QR code on event day.
5. Share your feedback from `Surveys` when the organizers open a survey.
6. Use CFS features when you are ready to submit talks.

When you transition into organizer responsibilities, use
[Choose Your Dashboard](../getting-started/choose-dashboard.md).
