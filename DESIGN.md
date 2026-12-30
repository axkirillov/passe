# Passe window design

> Inconsistent UI
>
> — the user, 2026-10-26

A reader should be able to tell which document is open, what Return will do and what needs
attention, even when those are three different rows. Keep those signals consistent as the
user moves between panes, opens a card or changes filters.

[ui/design.css](ui/design.css) defines the colours, type, spacing and controls shared by Passe
and its built-in plugins. Use those classes first. Keep layout specific to a pane in its own
stylesheet. A plugin owns the content, order and behaviour of its controls. The shared styles
must also work when a plugin is missing or a pane has moved.

## The window

Use the darkest ground for the reading column, a separate ground for the navigation panes
and a third for cards and menus. The pane headers share a 44px band. Keep the macOS window
controls clear of clickable content. The tab strip scrolls independently of that space and
moves below it in a narrow pane. It shows no scrollbar: tabs that do not fit fade out at the edge.

Line and Activity are lists. Align names, details and actions down the column. Put the age
at the right, with a consistent space for dismissal in Activity. Hovering or focusing the age
shows the exact local timestamp. Activity measures running work from its start and other
events from their latest update. At small widths let the age move below the title.
Subtle separators divide events. Use a stronger surface only when
it carries information, such as the open document or a confirmation.

The built-in Markdown reader centres a column up to 76ch wide. Text wraps, images shrink to fit,
and wide tables and code blocks scroll within the column. When a request source has an empty
queue, the centre shows the queue status and the new-task shortcut. Without a source it stays blank.
Relay controls its own documents.

## Rows and focus

| State | Visual cue | Selectors |
| --- | --- | --- |
| Pointer over a row | Neutral background, `--over` | `.row:hover`, `.part:hover` |
| Current keyboard choice | Accent tint and thin inset outline, `--pick` and `--pick-ring` | `.row[data-on]`, `.panel .item[data-on]` |
| Open document, current page or applied choice | Accent tint and a 3px left edge, `--current-edge` | `.row[data-screen]`, `.plate`, `.part[data-on]` |
| Pointer over the open item | Stronger tint, `--current-hover`, with the same edge | The current item on hover |
| Keyboard on the open row | Both the outline and left edge | `.row[data-screen][data-on]` |

Line shows the open document in the list when its group is visible. When it moves above a filtered
list, the separate `.plate` keeps the same inset, padding, colour and edge. The row stays in the
same place when its state changes. Use an inset shadow for these cues so they take no layout space.

Keep keyboard focus visible on buttons, links, fields and tabs. A palette row can sit under
the pointer while a different one will run on Return. The active letter lights up with its row.
In a menu the pointer moves the selection, so one item carries both signals.

## Type and spacing

Passe is monospace. `--family` sets the font of every pane and card and follows `--mono`, which
code, commands, paths and letter shortcuts use directly. Only key hints use the system font, through
`--keys`, because a code font squeezes ⌘, ⇧ and ⇥ into narrow columns.

| Measure | Default | Use |
| --- | --- | --- |
| `--label` | 10px | Surface names, section titles and tabs in the window header |
| `--small` | 11px | Metadata, counts, secondary text and key hints |
| `--body` | 12px in panes, 13px on cards | Text and row titles |
| `--heading` | 15px | The title of a wake, login or document card, and the field in a menu |
| `--lead` | 17px | The text field a card opens with, and the question a card asks |
| `--gutter` | 16px in panes, 20px on cards | Left and right content edges |
| `--inset` | 6px in panes, 10px on cards | Outer margin of a row |
| `--row-padding` | 8px vertically, 10px horizontally | Align the row text with the content edge |
| `--band` | 44px | Header and drag area |
| Corner radii | 4px, 6px, 8px, 14px | Marks, controls, rows and menus, cards |

Write headings and the tabs in the window header as small spaced capitals, with `.label` or
`.group`. Row and event titles are semibold. Keep the original case of user content, commands and
identifiers. Short labels and descriptions fit on one line where possible.
Allow long details, warnings and paths to wrap. A row title can truncate when its full text
is available elsewhere. In Line it fades out instead of ending in an ellipsis. The reader uses 15px
text with extra line spacing.

## Controls and cards

- **Rows.** A `.row` usually has a `.what` title, optional `.says` or `.where` detail
  and an `.age`. Keep the important part of a title visible beside icons and counts.
  Use `.group` for sections, and `.quiet` for loading and empty lists.
- **Status icons.** Line shows a common status as a still 13px outline icon under the age, in the colour of
  the row's state, with its words in a tooltip that opens at once, like the age's. A common working status has only the icon. A status that
  needs the user or is rare keeps its words. Do not use spinners.
- **Tabs and filters.** The top tab has an underline. Local choices use `.tabs` with
  `aria-selected`, `aria-pressed` or `data-on`. The Line's
  filter fields are one joined switch, so they do not look like the values below them. Each
  value has its own shape and colour, a name in sentence case and a lighter count. A chosen
  value has a neutral background. Allow controls to wrap.
- **Key hints.** In `.keys`, write the verb before the key, as in *Open ↩*, *Move ↑↓* and
  *Close esc*. Put each hint in its own `span` and the key in `kbd`. The style draws keys as plain
  text in the system font, like a Mac menu, and capitalises the first letter of a hint. Letter
  shortcuts in rows and menus keep their filled square. Keep a destructive key red only while
  pressing it would remove something.
- **Actions.** Use `.button` for a standalone action and `.button.primary` for the one action a
  card exists for, at the bottom right. Its key follows the label inside the button. Set
  `data-claim="danger"` on it when it removes something. The other buttons on a card are
  `.button.soft`, filled but without a border, so one action leads. Both are 30px high. In a list
  such as Activity the first button of each item, or its **Fix**, leads with the plain `.button`
  look and is not filled, and the buttons after it are `.button.beside`. Use `.action` for a link-like
  control inside a row and `.action.soft` for secondary actions. Use `.ref` for references.
  Keep status text outside interactive rows when it has no action.
- **Fields.** A card that starts with typing puts a `.lead` field first. It has no frame or fill,
  uses 17px text and shows focus with an accent caret. Its placeholder starts with a capital letter
  and says what the card is for. Use `.field`, with its frame and accent outline, for an input
  inside another control. A read-only preview in a picker should leave the focus cue on the
  selection.
- **Cards.** Place `.card` over `.scrim` on a transparent page. Standard cards start at
  7vh, are at most 760px or 88% wide and use up to 80vh. A card is one surface: its header and
  footer have no band and no border. Start with a `.lead` field or a `.head` title, not both: the
  title hides while the field after it is shown and comes back when the field is away or the card
  has failed. A `.head` after the field is a line of facts. Put lists in `.list`, which scrolls under
  a `--divider` line. The footer is `.keys`, with a `.count` at the left, `.hints` and then the
  buttons at the right. Leave out a hint when nothing needs it. When the page above the footer has
  its own filled button, as a task's page has, the footer's button is `.button.soft`. Allow the card to scroll
  when controls alone exceed the available height. The wide view uses 95% of the window.
  The host positions cards that frame an embedded document.
- **Menus.** A `.panel` anchors to its row. The target and its context appear once at the top.
  Keep shortcut letters and submenu arrows in their own columns. A menu that asks for text uses a
  `.menu-field.lead` with a `.menu-hint` under it and the buttons in `.menu-acts`. Bound the menu to
  the viewport and scroll long lists. A list that picks a button's value hangs from that button, and
  the card behind it does not change. Its rows repeat the button's parts, such as logo, name and dim
  detail. The row Return takes has the plain `--hover` fill, a check marks the current value, and thin
  lines separate the kinds, without headings.
- **Usage.** A `.track` is a 7px bar with a matching percentage. Two limits that belong together
  share one block: the one that matters more has the `.track`, the other has a 3px `.track.second`
  right below it. Each has its own line, with the name and percentage on the left and the reset time
  on the right: the first above the bars, the other below them. Keep both numbers visible so colour
  alone never has to convey the amount. Spending and credits are one small `--faint` line without a
  bar, and take the limit's colour from 80%.

## Messages and status

Describe what happened and give the next action near the relevant control. Preserve the
reason from the process that refused an action. Show paths and command names as code.
Use `.warning` for something to read before acting. Use `.trouble` for a failed action,
with `.fix` beside it when a plugin offers a remedy. Reserve `.lined` for notices and
confirmations within a surface.

Activity pairs a state icon with a title. Keep details under the title and group related
actions below them. Long details fold after three lines with a *more* or *less* control.
Grouped failures share a heading, a dismissal and any common action. A tracked item can
offer navigation and actions without a dismissal mark.

In Line, a parked row can show up to three lines of notes. A scheduled or waiting row
explains when it will wake or what it waits for. Keep these details separate from the
colour cue and preserve the group names and actions supplied by the plugin.

## Themes

A theme in `~/.passe/themes/<name>.yaml` supplies quoted hex values for any of the 26
Catppuccin colours and an optional `name`. Pick the theme in `~/.passe/passe.json`.
**Task ▸ Themes…** opens the files in the settings editor. Passe creates `macchiato.yaml`
if missing and uses Macchiato for omitted colours. An unreadable theme falls back to
Macchiato and produces an Activity item.

[The theme loader](src/colours.ts) sets the palette and the browser colour scheme
on `:root:root`. Saving the active theme updates the panes and the window background.
Use the roles from the shared stylesheet and derive tints with `color-mix` so they follow
the active palette. Claude and Gemini keep their own colours. The monochrome OpenAI mark
switches between black and white with the theme so it stays visible on light panes.

| Role | Palette | Use |
| --- | --- | --- |
| `--deep`, `--pane`, `--surface` | crust, mantle, base | Reading area, navigation, floating surfaces |
| `--hover`, `--line`, `--line-strong`, `--selection` | surface0, surface0, surface1, surface2 | Keycaps and hover base, lines, stronger lines, selection |
| `--title`, `--fg`, `--said` | text, subtext1, subtext0 | Titles, text, excerpts and detail on highlighted rows |
| `--dim`, `--faint` | overlay2, overlay1 | Metadata, secondary hints |
| `--accent`, `--ref` | sky, blue | Current item, actions and focus, external references |
| `--working`, `--idle` | green, yellow | Active session or available quota, idle state |
| `--needs`, `--danger` | peach, red | Attention or near limit, destructive action or spent quota |
| `--parked`, `--wake` | teal, lavender | Parked, scheduled or waiting |

The settings editor uses the shared controls around a monospace editing area. Its mode
indicator distinguishes insert and visual modes. The terminal and Neovim retain their own
font metrics, cursor and ANSI colours. They consume the palette directly, with Macchiato
fallbacks before the theme loads. The shell reads it again on `passe:theme`.

## Reviewing a change

Compare the same row in a full list, a filtered list and a menu. Move the pointer off the
keyboard choice and make sure Return still has a visible target. Check long names and paths,
a narrow pane, a short card, a light theme and a queue with no source. Keep controls reachable
when content wraps. [Line's CI checks](ui/src/line.test.ts) cover the shared row cues and
a minimum 4.5:1 text contrast on the default pane and card backgrounds, including hover and
selection. They also check keycap contrast.
