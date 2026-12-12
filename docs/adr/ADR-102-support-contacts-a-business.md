# ADR-102: Bizora support contacts a business

## Status

Accepted on 12 Dec 2026. Builds on the Admin portal (ADR-037, ADR-039), in-app notifications (ADR-016) and phone alerts (ADR-083).

## Context

The owner found, on 12 Dec, that the Admin portal could not help support reach a business:
- it showed no phone numbers, although businesses give one at setup and shops, staff and the online page may have their own;
- there was no way to chat on WhatsApp from it;
- support could not send a business a message of its own in the app. Only fixed notices existed: suspension, storefront take-down, plan notices and support replies.

## Decision

### Every phone number, once, with what it is for
The business page in the Admin portal has a **Contact** section first. It lists each number the business gave:
- the business's own;
- each company and shop;
- the WhatsApp number of its Bizora Online page;
- the people who work there.

A number given in several places shows once, with each place beside it ("The business, Shop: Balogun"). Numbers show the international way. The people table shows each person's phone under their email.

Anyone who can see a business (`businesses.read`) sees its numbers: they are account details, like the emails already shown. Its sales, money and customers stay private.

### WhatsApp and call
Staff who can act for a business (`support.act`) get **WhatsApp** and **Call** beside each number:
- **WhatsApp** opens a chat with a first line ready: "Hello, this is Bizora support, about {business}." Staff can change it before sending.
- **Call** is a `tel:` link.

Nothing is sent from Bizora itself, so there is nothing to log. The conversation is in the staff member's own WhatsApp.

### A message in the app
**Send a message in the app** (new ability `business.message`: super admin, support, operations) sends a message to:
- **the owners**;
- **owners and managers**: owners, administrators and managers;
- or **everyone who works there**.

Only people who can sign in now (status ACTIVE) get it. Suspended or removed staff do not.

The message:
- has 5 to 500 characters, as plain text;
- shows in the business's notifications as "Message from Bizora: …", from "Bizora";
- is also sent as a phone alert, through the same path as every notification;
- opens the notifications page when tapped.

The form shows a preview of what they will see. Businesses cannot reply in the app, and the form says so: if staff need an answer, they say how to reach them.

Both logs keep it:
- the staff log: who sent it, the text as its reason, the audience and how many people got it;
- the business's audit log, as `bizora.message_sent`.

The Admin business page's history lists it as "Sent a message in the app".

The help article on notifications explains these messages and warns that Bizora never asks for a password or PIN in one.

## Consequences

- Support can find a number and reach the owner in two clicks, from the business page.
- A message reaches people even when they do not read email, and support can choose who gets it.
- A message cannot be edited or recalled once sent. The preview is there to catch mistakes.
- Messages go to one business at a time. Sending one message to many businesses would need its own design (who chooses the businesses, limits, an approval).
- The Pidgin screens show "Bizora send you message: …"; the message itself is in the words support wrote.
