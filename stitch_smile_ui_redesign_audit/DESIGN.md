---
name: Obsidian Amber
colors:
  surface: '#0b1326'
  surface-dim: '#0b1326'
  surface-bright: '#31394d'
  surface-container-lowest: '#060e20'
  surface-container-low: '#131b2e'
  surface-container: '#171f33'
  surface-container-high: '#222a3d'
  surface-container-highest: '#2d3449'
  on-surface: '#dae2fd'
  on-surface-variant: '#d8c3ad'
  inverse-surface: '#dae2fd'
  inverse-on-surface: '#283044'
  outline: '#a08e7a'
  outline-variant: '#534434'
  surface-tint: '#ffb95f'
  primary: '#ffc174'
  on-primary: '#472a00'
  primary-container: '#f59e0b'
  on-primary-container: '#613b00'
  inverse-primary: '#855300'
  secondary: '#4edea3'
  on-secondary: '#003824'
  secondary-container: '#00a572'
  on-secondary-container: '#00311f'
  tertiary: '#ffbbbe'
  on-tertiary: '#67001b'
  tertiary-container: '#ff919a'
  on-tertiary-container: '#8c0028'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#ffddb8'
  primary-fixed-dim: '#ffb95f'
  on-primary-fixed: '#2a1700'
  on-primary-fixed-variant: '#653e00'
  secondary-fixed: '#6ffbbe'
  secondary-fixed-dim: '#4edea3'
  on-secondary-fixed: '#002113'
  on-secondary-fixed-variant: '#005236'
  tertiary-fixed: '#ffdadb'
  tertiary-fixed-dim: '#ffb2b7'
  on-tertiary-fixed: '#40000d'
  on-tertiary-fixed-variant: '#92002a'
  background: '#0b1326'
  on-background: '#dae2fd'
  surface-variant: '#2d3449'
typography:
  display:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: '600'
    lineHeight: 48px
    letterSpacing: -0.02em
  display-mobile:
    fontFamily: Inter
    fontSize: 30px
    fontWeight: '600'
    lineHeight: 38px
    letterSpacing: -0.015em
  headline-lg:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '600'
    lineHeight: 36px
    letterSpacing: -0.015em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.005em
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 26px
    letterSpacing: '0'
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: '0'
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0.01em
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.03em
  tabular-stat:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: -0.01em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-lg: 1.5rem
  margin: 1rem
  margin-md: 1.5rem
  margin-lg: 2.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system targets modern educators, school administrators, and pedagogical specialists operating in live observational and conference environments. The platform demands a cognitive-load-minimizing experience: rapid situational triage, instant status recognition, and frictionless multi-stakeholder documentation.

The aesthetic philosophy merges **Technical Refinement** with **Subdued Tactile Glassmorphism**:
- **Atmosphere:** Deep slate canvas surfaces punctuated by precision hairline grids and targeted amber radiant accents.
- **Demeanor:** Professional, authoritative, empathetic, and distraction-free during active classroom observations or sensitive evaluations.
- **De-cluttering Core Tenet:** Avoid nested box containers ("card-in-card" fatigue). Structural relationships must be expressed through rhythmic spatial stepping, hairline dividing planes (`rgba(255, 255, 255, 0.07)`), and tabular visual weight rather than compounding background fills.

## Colors

The palette leverages a dark-first hierarchy engineered for sustained low-light observation and high-focus conference sessions.

- **Primary (`#f59e0b` / Warm Amber):** Reserved for primary navigation vectors, focal key actions, active conference states, and pedagogical caution indicators (yellow cards).
- **Secondary (`#10b981` / Emerald):** Signals positive interventions, completed milestones, mastered criteria, and green disciplinary/praise tags.
- **Tertiary (`#f43f5e` / Rose Crimson):** Urgent state triggers, critical interventions, immediate behavioral timeouts, and red cards.
- **Info & Status (`#0ea5e9` / Sky Blue):** Cooldown intervals, neutral informational notes, and apprentice/in-training statuses.
- **Surfaces & Neutrals (`#0f172a` base):**
  - Canvas Base: `#090d16`
  - Elevated Surface: `#0f172a`
  - Container / Overlay Layer: `rgba(30, 41, 59, 0.65)` with backdrop blur.
  - Border Hairline: `rgba(148, 163, 184, 0.12)`

## Typography

The typography uses Inter across all viewports to provide consistent legibility and unified metric alignment.

- **Tabular Figures:** All numeric metrics, observational timestamps, classroom statistics, and conference timers must declare `font-variant-numeric: tabular-nums` to prevent horizontal jitter during real-time data syncs.
- **Hierarchy Calibration:** Maintain high tonal separation between body text (`#cbd5e1` / slate-300) and tertiary metadata (`#64748b` / slate-500) to ensure immediate scannability across dense observation matrices.
- **Display Restraint:** High-impact weights (`600`) are reserved solely for critical metric readouts, category demarcations, and top-level student/conference headers.

## Layout & Spacing

The layout model is driven by an adaptive fluid column framework designed for diverse deployment settings (from handheld observation tablets to high-resolution conference room displays).

- **Breakpoint Architecture:**
  - **Compact (< 768px):** 4-column layout with `margin: 1rem` and `gutter: 1rem`. Dynamic observation controls collapse into a sticky bottom sheet.
  - **Tablet (768px – 1024px):** 8-column layout with `margin-md: 1.5rem`. Split-screen view for simultaneous student ledger monitoring and event marking.
  - **Desktop / Display (> 1024px):** 12-column layout capped at 1440px with `margin-lg: 2.5rem` and `gutter-lg: 1.5rem`.
- **Rhythm & Structure:** Rely on linear vertical gutters (`space-md`, `space-lg`) instead of nesting cards inside cards. Sub-sections within panels are separated by 1px slate hairlines rather than distinct background tiers.

## Elevation & Depth

Visual hierarchy uses frosted optical depth combined with crisp vector boundaries rather than muddy, dark shadows.

- **Surface Tiers:**
  - **Tier 0 (Canvas):** Pure deep slate base (`#090d16`).
  - **Tier 1 (Panels & Master Cards):** Dark slate fill (`#0f172a`) framed by a subtle 1px border (`rgba(255, 255, 255, 0.08)`).
  - **Tier 2 (Floating Action Trays / Modals):** Translucent backdrop (`rgba(30, 41, 59, 0.75)`) with an integrated 16px blur (`backdrop-filter: blur(16px)`).
- **Shadow Profile:** Shadows are ultra-diffused with minimal opacity: `0 10px 30px -10px rgba(0, 0, 0, 0.5)`. Hover states introduce subtle perimeter luminescence using 10% opacity tints of the relevant semantic status color rather than standard drop shadows.

## Shapes

The geometric framework balances human warmth with data-dense clarity.

- **Base Radius (12px / `rounded-xl`):** Applied uniformly to interactive elements, input fields, dropdown menus, button structures, and individual metric badges.
- **Enclosure Radius (16px / `rounded-2xl`):** Applied to primary module containers, modal overlays, observation session canvases, and floating conference control sheets.
- **Pill Badges (`9999px`):** Reserved strictly for single-token statuses (e.g., student tags, live observation indicators, cooldown counters).

## Components

### Buttons
- **Primary:** Solid warm amber fill (`#f59e0b`), dark slate text (`#090d16`), semi-bold. On hover, apply micro-brightness elevation without vertical shift.
- **Secondary / Ghost:** Transparent background with subtle perimeter hairline (`rgba(255, 255, 255, 0.12)`) and light slate text (`#e2e8f0`). On hover, transition to `rgba(255, 255, 255, 0.05)`.
- **Semantic Event Triggers:** High-intensity icon buttons for live student evaluations (e.g., Green Card Praise, Red Card Timeout) featuring semi-transparent semantic fills with solid glowing hairline borders.

### Chips & Semantic Status Badges
- Pill-shaped (`rounded-full`), `space-xs` vertical padding, `space-sm` horizontal padding.
- Employs a low-opacity contextual tint (e.g., Emerald at 15% opacity for Master/Praise) coupled with a solid foreground glyph and typography for immediate accessibility.

### Cards & Panels
- Single-tier construction with 16px radius (`rounded-2xl`), slate fill (`#0f172a`), and clean hairline stroke.
- Content sections inside cards are delineated by spacing (`space-md`) and 1px dividers, strictly prohibiting nested card containers.

### Inputs & Selectors
- Background fill: `rgba(15, 23, 42, 0.8)`.
- Border: 1px `rgba(148, 163, 184, 0.2)`. 
- Focus state: Border transitions to `#f59e0b` accompanied by a 2px diffused amber outer halo (`rgba(245, 158, 11, 0.15)`).
- Input text: `#f8fafc` with placeholder values set to `#64748b`.

### Checkboxes & Segmented Toggles
- Custom squared-rounded (4px) checkboxes with slate borders. Checked state triggers solid Emerald or Amber fill with dark high-contrast checks.
- Segmented switches feature an elevated slate slider running over a sunken dark base.

### Specialized Conference Components
- **Observation Live Feed:** Real-time stream with tabular timestamps (`tabular-stat`), color-coded semantic vertical bars (2px width) marking observation intensity (Green, Amber, Crimson, Sky Blue).
- **Cooldown Interval Timer:** Radial or pill countdown tracker with Sky Blue perimeter line and monospaced numeric counter.