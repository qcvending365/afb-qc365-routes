# Accessibility: what's built in, and how to test

## Built in

- One `h1` per screen, with `h2` and `h3` sections. Screen-reader users can jump by heading (VoiceOver rotor → Headings; TalkBack reading controls → Headings).
- After each screen change, focus moves to the new `h1` and the page title updates.
- Header, main and skip-link landmarks.
- Checklist items are native radio groups (`fieldset` + `legend`), so they're announced as "1. Checked in with the site contact, Done, radio button, 1 of 2".
- Every button says what it does: "Take photo", "Remove photo 2", "Copy Charlotte City link", "Open map for Ashley Park: Drink machine".
- Status changes are announced politely ("Photo added. 2 photos total.", "Visit to Ashley Park: Drink machine completed.").
- Validation errors appear in an alert box that takes focus. Each error is a button that jumps to the field to fix, and the list updates as items are fixed.
- Photos have alt text. The driver can describe each photo, and the owner hears that description.
- The plain-text brief is ordinary text in reading order, plus copy, share and download. **Read aloud** uses the device's built-in speech (no account needed): the whole brief, or one part at a time (Status and team, Still to do, Issues and low change, Completed visits), with Pause, Resume, Stop and three reading speeds.
- Route pages have **Hear route status**: visits done, next stop and window, open issues and reminders.
- **Display and sound** settings (link at the top of every screen) are saved per phone: text size, high contrast, **spoken confirmations and errors**, **sounds** for success and errors, and reading speed. Spoken messages and sounds are separate switches and are off by default, so VoiceOver and TalkBack users don't hear every message twice. Reading stops when you leave a screen.
- Large touch targets (at least 56px), 18px base text, text zoom supported, colors checked for contrast (the validator enforces 4.5:1 on brand buttons), reduced-motion and Windows high-contrast support.
- **Display settings for low vision** (owner view, top): Normal, Large (125%) or Extra large (150%) text, and a High contrast theme (yellow and white on black). Saved on that phone and applied to every screen. Normal follows the iPhone's own Text Size setting (Settings → Accessibility → Display & Text Size → Larger Text). At Extra large, two-column layouts stack into one column so nothing needs sideways panning under iPhone Zoom.
- Automated check: axe-core (WCAG 2 A and AA plus best practices) reports no violations on the home, route, visit, owner and settings screens, in normal and high-contrast extra-large modes.

## Setting up Mr. Brown's iPhone

1. Open the owner link in Safari, then **Share → Add to Home Screen**, so it opens like an app.
2. Owner view → **Display settings**: choose the text size and contrast he reads best. Try **Extra large** with **High contrast** first.
3. iPhone Zoom (Settings → Accessibility → Zoom) works on top of this. With bigger app text he needs less zoom and less panning.
4. Show him **Read whole brief**, and the part buttons under it (Status and team, Still to do, Issues and low change, Completed visits). Set the reading speed he likes under Display and sound.
5. If he uses VoiceOver, the headings (Today at a glance, Team today, Plain-text brief, Reminders, Issues, Routes) are the fastest way around.

Automated checks cannot replace testing with real screen readers. Run the script below before go-live.

## Test script (about 15 minutes per phone)

**iPhone:** Settings → Accessibility → VoiceOver → On (or triple-click the side button if the Accessibility Shortcut is set up). Use Safari.
**Android:** Settings → Accessibility → TalkBack → On. Use Chrome.

1. Open a driver route link. Confirm the route name is read first and "Demo… saved on this device only" is reachable.
2. Swipe through the stops. Each one should say its name, address, window and status.
3. Open a stop. Navigate by headings: Stop details, Checklist, Issue details, Photos, Other notes.
4. Choose **Complete visit** with nothing filled in. The error list should be read out. Activate an error and confirm focus jumps to that item.
5. Answer every checklist item by double-tapping Done or Issue. Confirm the selection is announced.
6. Choose **Take photo**. The camera opens. Take a photo and confirm "Photo added" is announced. Repeat with **Upload photo from phone**.
7. Describe the photo, complete the visit, and confirm "Visit … completed" is read on the route screen.
8. Open the owner view (`#/owner`). Navigate by headings. Read the brief with swipes, then try **Read brief aloud** and **Stop reading**.
   Tip: with VoiceOver or TalkBack on, the device's speech and the screen reader can talk over each other. Pause the screen reader, or just read the brief with it.
9. Expand a completed visit under Routes and confirm its photos have meaningful descriptions.
10. Repeat with text size set to the largest (Settings → Display → Text Size) and confirm nothing is cut off.
