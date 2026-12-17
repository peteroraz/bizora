# ADR-113: My Books, part 1: books, categories and people

## Status

Accepted on 17 Dec 2026. Task MB1 of the My Books and Cooperatives plan. Builds on ADR-106 (accounts without a business), ADR-107 (spaces), ADR-108 (plans) and ADR-112 (notifications for people). Migration 0082.

## Context

Phase 1 gave people an account without a business, spaces with roles and row-level security, plans and a pilot switch. My Books needs its first screens: a person makes a book, sets up its categories and the people they deal with, and finds their books again. Records come in MB2.

## Decision

### A book is a space

- `POST /api/v1/books` makes a space of kind `book` through `SpacesService.create`. The book's own row and its starting categories are written by a `setUp` callback, in the same transaction and under the same row-level security, so a book never exists without them.
- **Who can make one:** only a person's own sign-in (an account or business session, never a shop phone or staff), with the `my_books` pilot switch on (`FEATURE_OFF` otherwise).
- **The plan's `books` limit** counts the active books the person owns. Archived books don't count, and bringing one back checks the limit again (`PLAN_LIMIT`, 402).

### Tables (all with `space_id` and row-level security, ADR-107)

- **`books`:** the kind of book (13 types, from personal spending to money collected for others), what its total means and a note.
  - The total means what was recorded, money held for others (`money_collected`), or money owed (`personal_loans`). It is fixed when the book is made, so reports in MB5 can't change its meaning later.
- **`book_categories`:**
  - a name (unique in the book, ignoring case), money in, out or both, a position, and hidden or shown;
  - categories are hidden, never deleted, so old records keep theirs.
- **`book_people`:**
  - a name, a phone and a note;
  - two people may share a name. The API says so (`sameName`) and the screen tells the person.

### Rules

- **Currency** is fixed when the book is made, from a short list.
- **Rename and note:** `book.manage` (the owner).
- **Archive and restore:** `book.manage`.
- **Delete** is only for a book with nothing in it: no evidence and no confirmation links (records join this check in MB2). The space is marked `closed`, which SpaceGuard already treats as not there, and the audit trail is kept. A book with anything in it can only be archived.
- **Categories:** adding one needs `book.record`; renaming or hiding one needs `book.manage`.
- **People:** adding and editing need `book.record`.
- **A group's id on a book route** answers 404, like a missing book.

### Screens (outside `/app`)

- **`/me`, the My Books home:**
  - the person's books, with archived ones on their own list;
  - what's new for them (ADR-112), and phone alerts kept on their account (`/api/v1/me/push`);
  - a switch to their shop when they have one;
  - when the pilot switch is off, a plain note that My Books isn't switched on yet.
- **`/me/books/new`:** start a book.
- **`/me/spaces/[id]`:** the book: categories, people, details, archive, restore and delete.
- **Sign-up:** `/register?start=books` is the pilot sign-up link. It asks no business questions and opens `/me`.
- **Sign-in:** password and Google sign-in send a person without a business who signed up for My Books or groups to `/me`, not to business setup. Business setup links to My Books.
- **The shop's account menu** shows "My books" to people the switch is on for.
- The page pass is renewed for `/me` pages as for `/app` (ADR-026). On sign-out, the phone's alerts are dropped from the person's account too.

### Help

The help articles' modules belong to the business app (`/app`). My Books help gets its own module with MB2, when there is something to record.

## Consequences

- A person can try My Books from a link without starting a business, and a business owner can open their books from the shop.
- The isolation matrix covers every new route, with B's book, category and person ids.
- Starting categories are stored in English. People can rename them; translating them is a later choice.
