# passe — design

> Inconsistent UI
>
> — the user, 2026-10-26

One language for passe's window, so that every pane is drawn from the same decisions instead of
carrying its own copy of them. This file holds the decisions and the reasons. `ui/design.css` holds
the values and the recurring parts, and every pane loads it; a pane's own `<style>` keeps only what
is that pane's alone. The CSS carries no comments: the why is here.

Two things in the window are not passe's to draw. Relay's document fills the middle column and
keeps relay's own look, Tokyonight, until relay gets a language of its own; its ground, `#16161e`,
is darker than any pane's, so the frame still reads as the frame. The terminal and the file editor
copy Ghostty, Catppuccin Macchiato through and through, and stay exactly as they are.

## Principles

**One colour, one claim.** A colour on screen says one thing, and says it everywhere. Green means
*working*, whether it is a dot beside a group, *a session is on it* under a row, or the fill of a
usage bar that is under its limit. A pane never names a palette colour; it names the claim.

**Nearer is lighter.** The window is a ladder of grounds. The document is deepest, the panes around
it are a shade lighter, a card over them lighter still, and the thing under the pointer lightest of
all. That ladder is the whole visual argument of the window: this side is the frame, that side is
the thing being read, this is the thing you are about to act on.

**Ground, not edges.** Where the keyboard is, and what the pointer is over, is a change of ground.
A painted border would say *this row is doing something*; the row is only where the keys are. The
one edge the language paints is the 2px inset on the row whose document is on screen and on the
page you are in: *this one is the one*, which is a stronger claim than *the keys are here*.

**Named once.** A surface says what it is once, in a small uppercase label, in the one colour
nothing else on it uses. The same colour then marks the one thing you could do: the letter that
runs a command, the key that opens a worktree, the row that is finished and could be torn down.

**One card.** Cards a keystroke apart are one card: the same width, the same height from the top,
the same corners and shadow. A card that stood somewhere else would read as a different window
rather than the same gesture asked another way.

**Quiet by default.** The second line of anything is dim. Colour is spent only on a claim, so that
a row with nothing to say about itself says nothing. Warm rather than red for a thing to read
before you act: it is not a fault.

**Say it where he is looking.** A command that could not happen says why on the card that is still
up, in the words of the process that refused, with the fix beside it. Not on stderr, and not in a
dialog of its own.

**One family.** Everything is monospace. The settings editor was the one sans-serif pane and is
not any more.

## Themes

A theme is `~/.task/themes/<name>.yaml`: the 26 Catppuccin colours by Catppuccin's names, as quoted
hex strings, and an optional `name`. The palette layer of `ui/design.css` is Macchiato's; passe
writes the theme over it as `:root:root{--crust:…}`, so a theme changes hex values and never which
colour means what. The roles below stay fixed in the stylesheet. A colour a theme leaves out is
Macchiato's, so a theme can be three lines.

`"theme": "<name>"` in `~/.task/passe.json` picks one. Passe writes `macchiato.yaml` on first
start when it is missing. A change to the picked file or to `passe.json` applies when it is
saved: the sheet is inserted into every pane and replaced on the next change, and the panes that
draw their own colours, the terminal and the file editor, read the variables again. The window's own
ground, which shows before a page has loaded, is the theme's crust.
A theme that is missing or does not read is Macchiato, and an Activity item says why. Task ▸ Themes… lists the files like
Workflows… and opens one in the settings editor.

Two things are not themed. The marks of Claude and OpenAI are the makers' own. Relay's document
keeps its own look. The shadows are black, and a
light theme keeps them.

## Colour

The palette is Catppuccin Macchiato unless a theme says otherwise (see *Themes* below). The names
and hexes below are Macchiato's; the names are Catppuccin's own and the claims are passe's. Only the
two maker's marks come from outside the palette.

### Grounds, deepest to nearest

| Name | Hex | Where |
| --- | --- | --- |
| crust | `#181926` | the document column when passe draws it: the empty screen, the settings editor |
| mantle | `#1e2030` | a pane beside the document: the line, the usage pane, the pages; the settings editor's header and footer |
| base | `#24273a` | a card over the panes, a menu, the terminal, the file editor |
| surface0 | `#363a4f` | hover, the keyboard's row, and every line |
| surface1 | `#494d64` | a stronger line: the ground of a usage track |
| surface2 | `#5b6078` | a selection, as in the terminal |

The scrim behind a card is crust at 62%. The notice over the settings editor is crust at 94%.

### Text, loudest to quietest

| Name | Hex | Role | Token |
| --- | --- | --- | --- |
| text | `#cad3f5` | a title: a session's name, the card's subject, the page you are in | `--title` |
| subtext1 | `#b8c0e0` | text | `--fg` |
| subtext0 | `#a5adcb` | a second voice under a title: lines quoted out of a log, a task's own words | `--said` |
| overlay1 | `#8087a2` | dim: a time, a path, a key hint, a count, the second line of a row | `--dim` |
| overlay0 | `#6e738d` | faint: a placeholder, a line number, a disabled key | `--faint` |

### One claim each

| Name | Hex | Claim | Token |
| --- | --- | --- | --- |
| sky | `#91d7e3` | the card's name; the row whose document is on screen; a thing you could do | `--accent` |
| blue | `#8aadf4` | a reference: a PR, a ticket, the page you are in, the digit beside a row | `--ref` |
| green | `#a6da95` | working; a session is on it; under the limit; insert mode | `--working` |
| yellow | `#eed49f` | idle; waiting on something | `--idle` |
| peach | `#f5a97f` | needs you; a thing to read before you act; near the limit; a selection in the editor | `--needs` |
| red | `#ed8796` | no window; a teardown; spent | `--danger` |
| teal | `#8bd5ca` | parked | `--parked` |
| lavender | `#b7bdf8` | scheduled, waiting and ready to wake | `--wake` |

Scheduled and Waiting use lavender, not the nearer sapphire: the dot in the line must not look like
the card's sky accent.

### Marks from outside

| Hex | Claim | Token |
| --- | --- | --- |
| `#d97757` | Claude's mark on a row | `--claude` |
| `#ffffff` | OpenAI's mark on a row | `--openai` |

### Washes

A claim's colour is also used translucent, as ground or as a line, so that the thing it marks keeps
its own text. There are three strengths and no others:

| Strength | Used for |
| --- | --- |
| 12% as ground | a search hit, a chip, the tab you are on, the row on screen, the page you are in, the ground of a trouble line |
| 18% as ground | hover over something already washed |
| 35% as a line | the border of a trouble line, of the Fix button, of a notice inside a card |

Washes are written `color-mix(in srgb, var(--claim) 12%, transparent)`, never as a second hex.

## Type

One family: `ui-monospace, SFMono-Regular, Menlo, monospace`. Weight 400, and 600 for a title and
for a label. Leading 1.5 everywhere. Nothing is tracked except the label.

| Size | Role |
| --- | --- |
| 10px | the label |
| 11px | small: the second line of a row, a key line, a time, a count, a note, a trouble line, a path |
| 12px | a pane: the line, the usage pane, the pages, the empty screen |
| 13px | a card; the settings editor's header and footer |
| 14px | a field you type into; the settings editor's text |
| 22px and 56px | the title and the mark of a notice that covers the whole window |

Sizes between these do not exist. The old 11.5px is 11; the old 12.5px is 12.

**The label** is 10px, weight 600, uppercase, tracked `.12em`. It names the surface you are on,
once, in sky; it names a group of rows in the group's colour with a 6px dot before it, or in dim
when the group has no colour.

## Space

Spacing steps by 2px up to 16, then 20, 24 and 44.

| Measure | Value |
| --- | --- |
| the gutter of a pane or a card | 16px |
| the gutter of a menu | 12px |
| the top band of a pane, where the traffic lights and the drag region are | 44px |
| a row's ground, inset from the gutter | 6px, so the row's text sits on the gutter |
| a row's padding | 7px 10px |
| rows apart | 2px |
| a group's label | 20px above, 6px below |
| a card's padding | 14px above the label, nothing at the sides, the key line at the bottom |
| the key line | 9px above, 11px below |
| a lined box's padding | 9px 10px |
| a lined box inside a card, from the gutter | 0 16px, 11px below |

## Shape

| Radius | What |
| --- | --- |
| 2px | a mark inside text: a hit, a chip, a tab |
| 4px | a control: a field with a line around it, a button, a scrollbar thumb |
| 6px | a row, a lined box, a menu |
| 10px | a card |
| pill | a usage track |

Lines are 1px surface0. A card's shadow is `0 24px 64px rgba(0, 0, 0, .55)`; a menu's is
`0 6px 18px` in crust at 70%. The inset edge on the row on screen is 2px, as an inset
box-shadow in the claim's colour. A dot is 6px, round, in the colour of the thing it stands for.
Scrollbars are 8px wide with a surface0 thumb at radius 4; inside a menu, 6px.

## Parts

Each part is a class in `ui/design.css`. A pane uses the part and adds nothing to it; a pane that
needs something different has found a new part, which goes in the stylesheet and in this list.

**A pane** `body` fills its column with mantle, 12px text in `--fg`, no text selection and the
default cursor. Its top 44px is the drag region. Its scrollbars are the language's.

**A card** `.card` stands over a scrim at 7vh from the top, `min(760px, 88%)` wide, at most 80vh
tall, on base with a surface0 line, radius 10 and the card shadow, 13px text. The label is first
and the key line is last; between them, a list, a field, or a question. Every card is this card:
the palette, the tasks, the worktrees, the workflows, a new task, a question to the editor, a
session's actions.

**The scrim** `.scrim` dims the panes behind a card and closes it on a click. The wake card is the
exception: it ends only with Wake or Snooze. The card's own
page is transparent all the way down, because the view is composited over the panes and ground
painted there would be ground over the window.

**A label** `.label` as in Type above.

**A card header** `.head` is the card's first line: the label, then what the card is about, and a
count `.total` at the right in dim, 11px. It sits in the gutter with 9px under it, the same on every
card, and the field or list below it adds no space of its own.

**A row** `.row` is a title line in `--fg` with a dim second line at 11px, inset 6px from the
gutter, padded 7px 10px, radius 6, 2px from the next. Hover and the keyboard's row are surface0
ground, and there the dim line rises to `--said`: overlay1 is under 4.5:1 on surface0 and on a
wash, subtext0 is not. A row that can be acted on has the pointer cursor; one that cannot has the
default. A list that can be chosen from is built of rows, whatever pane it is in: a task's
sessions and files, the answers under a question.

**A row title** `.what` is the row's name in `--fg` at weight 400, cut with an ellipsis. It goes to
`--title` only on the row that is on screen. Bold `--title` is for the one thing a surface is
about, a card's subject or the task you opened, never for every row of a list.

**An age** `.age` sits at the row's right edge: dim, 11px.

**A highlight** `.row[data-screen]`, `.part[data-on]` marks the row whose document is on screen
and the page you are in: a 12% wash of the claim's colour as ground, a 2px inset edge in the
claim's colour, and the title in `--title`. Hover over it is the 18% wash.

**A key line** `.keys` is the last line of a card or an empty screen: 11px, dim, each entry a key
and then what it does, `.75rem` apart. The key is a `kbd` in `--fg`, bare, with no box around it.
The key that removes something is in `--danger` only while a press would remove it. The key that
closes stands alone at the right, after `.spacer`.

**A trouble line** `.trouble` says why a thing could not happen: 11px in `--needs`, on a 12% peach
wash with a 35% peach line, radius 6, padded 9px 10px, keeping the message's line breaks. A name or
a path inside it is in `--fg`, with no backticks on screen. It is followed by the action
button when a plugin offers an error action, and the two are shown and hidden together.

**A warning** `.warning` is a thing to read before you act, where nothing has failed: bare
`--needs` text at 11px, with no box. The line's *stale* bar, a lost row's *why*, a task's warning,
what removing a worktree loses. When something could not happen, it is a trouble line instead.

**A button** `.button` is the one boxed thing you press: 11px in the colour of its claim, sky when
it has none, a 35% line of that colour, radius 4, padded 3px 9px. Hover is a 12% wash. Disabled, it
goes to 70%. Activity's offer is a button.

**The action button** `.fix` is a button with its own place: right-aligned 6px under the
trouble line. Its label and marked key are the plugin's. Pressed, it says *Starting — see Activity*.
With no plugin offering an error action, it is hidden.

**A failure** is never a card. It is an Activity item marked `!`. Open failures share one item:
with several, `.activity-group` titled *N failures*, each failure an `.activity-member` below the
heading, its title in `--fg` at 12px, its target and detail as in any item, a line between members.
The group has one × and one action button for all of them.

**A tracked item** is an Activity item in accent, state `tracked` (default icon `↻`, or the item's
`icon`): no ×, not counted, and footer `.activity-buttons` for **go to it** and any action button
such as **dismiss**. Any item's detail longer than three lines is clamped to three, `[data-clamped]`,
with a `.activity-more-detail` text action, *more* or *less*.

**A text action** `.action` is a small action inside a row or a heading: bare text in sky, no box,
underlined on hover. `.action.soft` is the same in dim, for the action that steps back: *leave it*,
*forget*, *dismiss*. The colour of the row says parked; the action does not repeat it.

**A reference** `.ref` is a pull request or a ticket: `--ref` text. `.ref.link` opens it, with the
pointer and an underline on hover. A PR is blue in every pane.

**A field** `input`, `textarea` on a card is bare: no line, no ground, 14px, the placeholder dim,
text selectable and the text cursor. A field inside a menu or a list has a surface0 line, radius
4, padding 5px 7px, and mantle ground. Focus is a 1px sky outline, inset 2px.

**A chip and a hit** `.chip`, `.hit` are the same mark: `--fg` text on a 12% sky wash, radius 2,
padded 0 4px.

**Tabs** `.tabs` choose one of a few: 11px, each tab dim and padded 0 4px, the one you are on the
chip's mark, `[data-on]` or `aria-pressed`. The tasks card's tabs, Activity's tabs, and on a new
task the VM · local pair and a model's efforts are all tabs; no brackets.

**A menu** `.panel` is anchored to a row: 260px wide, base ground with a surface0 line, radius 6
and the menu shadow, 12px text, a 12px gutter. Its items are rows without the inset; the item the
keys are on is surface0. Its separators are surface0 lines. Its target, at the top, is a title with
a dim line under it.

**A lined box** `.lined` holds a thing inside a pane that is not a row: an activity card, a notice
inside a card, a confirm question. A surface0 line, radius 6, no ground of its own, padded 9px
10px. A notice that carries a claim takes the claim's wash and line instead.

**A usage track** `.track` is a 6px pill on surface1, filled in `--working`, `--needs` or
`--danger` as the limit is under, near or spent; the number beside it in the same colour, weight
600.

**An empty line** `.quiet` is what a list says when it has nothing to show or has not read yet:
dim, the surface's own size, padded 22px 16px. Both cases say it the same way, because neither is
an error. Every list says it with `.quiet`, Activity and the task view too; only the line's empty
screen, which fills the whole pane, is centred.

**A maker's mark** `.maker` is 12px square beside a session's name, in the maker's colour.

**A parked row** `.parked` keeps the standard worktree title above a dim note of up to three lines.
The Parked filter already names the state. In mixed lists, `parked` sits beside the repository.
With no note, the detail says `parked without a note` instead.

**A wake row** `.wake` uses the filter to distinguish a time from a condition. Its detail says
when it will wake, what it waits for, or that it is ready to wake. A ready row takes the wake colour
and opens the wake card on click.

**A group heading** `.group` is a label with a dot, in the group's colour, with the count `.n`
after it in dim at weight 400. It is the one section heading: the line's groups, the task view's
conversations and files, and the kinds in a new task's list. Where a section follows other content, a surface0 line goes
above it.

## Words on screen

Lines in a pane are short and lower case: *the queue is empty*, *scanning…*, *a session is on it*.
A capital is for a name, Claude, Finder, Activity, and for the first word of a sentence that ends
in a full stop. No exclamation marks, no *please*, no *error:*.

A key line names the key and then the verb: *↵ open*, *↑↓ move*, *esc close*. Keys are written as
glyphs, ⌘ ⇧ ⌃ ⌥ ↵ ⇥ ↑↓, and *esc* in letters.

A thing in progress ends in an ellipsis, *reading every task on disk…*. A count is a small honest
number, *4 commands*. A time is an age in the row's corner, *3m*, *2h*, *4d*.

A refusal is said in the words of the process that refused, on the card that is still up, and
names what it could not do before it says why. The names and paths in it are in text colour, not in
backticks: a backtick on screen is the mark of a page that did not read its own message.

A row says what a thing is and, under it, the one fact about it that is happening now. It does not
say what a session is doing.

## The two panes that stay as they are

**The terminal** is the shell's own frame, copied from Ghostty: base ground, text in Catppuccin's
`text`, its buttons in `subtext0`, system-ui at 12px, Hack Nerd Font Mono at 16px inside the shell,
a rosewater block cursor. **The file editor** is the same frame around Neovim, at 14px, its buttons
on surface0 with a surface2 line. Both use the palette above with no role tokens, and neither loads
`ui/design.css`; the palette arrives as variables in the sheet the theme inserts, and each page
writes the Macchiato hex as the fallback of its `var()` for the instant before it does. The shell
reads its ANSI colours from the variables through `ui/src/colour-theme.ts` and redraws on the
`passe:theme` event.

## The settings editor

The settings editor is the one pane that is an editor and not a list. Its chrome is a pane's:
mantle header and footer, 13px, monospace. Its text is 14px on crust. The editor's theme in
`ui/src/theme.ts` takes the palette: crust for the ground, surface0 for lines, surface2 for a
selection, a rosewater caret as in the terminal, and for syntax mauve for a keyword, green for a
string, peach for a number, blue for a function, sky for a variable the language defines, teal for
a type, red for a tag, overlay0 italic for a comment. The mode word in the footer is dim in normal
mode, `--working` in insert, `--needs` in visual. The notice that covers the editor marks a save in
`--working`, a refusal in `--danger`, a wait in `--idle`.

## In code

`ui/design.css` is loaded first by every pane that is passe's, and `build.mjs` copies it into
`dist/` beside the pages. It has two layers:

1. **The palette**, named as Catppuccin names it, all 26: `--rosewater` … `--lavender`, `--text` …
   `--overlay0`, `--surface2` … `--crust`. Macchiato's values are the sheet's; a theme replaces them.
2. **The roles**, named as the claims above: `--title`, `--fg`, `--said`, `--dim`, `--faint`,
   `--accent`, `--ref`, `--working`, `--idle`, `--needs`, `--danger`, `--parked`,
   `--wake`, `--claude`, `--openai`; the grounds `--deep`, `--pane`, `--surface`, `--hover`,
   `--line`, `--line-strong`, `--selection`, `--scrim`; and the measures `--gutter`, `--radius-mark`,
   `--radius-control`, `--radius-row`, `--radius-card`, `--shadow-card`, `--shadow-menu`.

A pane uses roles, never palette names, and never a hex. A pane's own `<style>` holds its layout
and nothing the stylesheet already says. Each pane's Content-Security-Policy allows
`style-src 'self'` for the shared sheet beside its inline block.
