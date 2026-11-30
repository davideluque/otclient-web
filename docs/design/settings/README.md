# Settings redesign: reference mockups

The approved look for the Settings screen, on the TV and on a phone. The
behaviour is specified in the issue that links here; this folder is the
visual reference.

| Board | Size | Mockup | Screenshot |
|---|---|---|---|
| TV, Display section, a choice row focused | 1280×720 | [tv-display.html](tv-display.html) | [tv-display.png](tv-display.png) |
| TV, Controller section, an action row focused | 1280×720 | [tv-controller.html](tv-controller.html) | [tv-controller.png](tv-controller.png) |
| Phone, Display section | 390×844 | [phone-display.html](phone-display.html) | [phone-display.png](phone-display.png) |

![TV, Display](tv-display.png)
![TV, Controller](tv-controller.png)
![Phone, Display](phone-display.png)

## How to use the HTML

Read colours, sizes, spacing and radii from the HTML. Do not paste it into the
game:

- It uses flexbox `gap`, which the TV's browser (Chromium 79) ignores. Use
  margins, or grid, where `gap` works.
- It loads its fonts from Google Fonts. The game must ship the fonts itself.
- Values, labels and the character line in the corner are sample content.

## Colours

| Role | Value |
|---|---|
| Screen background | `#0c0d13` |
| Panel | `#171923` |
| Panel border | `#2c2f3e` |
| Focused row, current section, dividers | `#262938` |
| Help strip | `#1e2130` |
| Control well (segmented control, slider track, switch off) | `#11121a` |
| Control border | `#343849` |
| Selected option in a row that is not focused | `#3a3d50` |
| Accent: focus border, switch on, selected option in the focused row, selected tab | `#6cb2ff` |
| Text on the accent | `#1b1d2a` |
| Body text and TV section title | `#ecebe4` |
| Settings screen title | `#f4f1e4` |
| Section names and options that are not selected | `#b9b7ad` |
| Hints and notes | `#a9a8a0` |
| Button legend outline | `#6d6f80` |

The accent is blue on purpose. Do not bring back yellow or gold for focus here.

## Type

- Headings ("Settings", the section title): Alegreya, weights 500 and 700.
- Everything else: Alegreya Sans, weights 400, 500 and 700.
- TV sizes at 1280×720: screen title 40 px, section title 30 px, rows and
  section names 22 px, options 19 px, help 19 px, legend 16 to 18 px.
- Phone sizes: title 28 px, rows 17 px, options and tabs 16 px, hints 14 px.
  Every touch target is at least 44 px high.

## Updating the screenshots

The screenshots were taken with headless Chrome at twice the board size. If a
mockup changes, retake its screenshot in the same change.
