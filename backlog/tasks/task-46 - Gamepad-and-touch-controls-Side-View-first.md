---
id: TASK-46
title: Gamepad and touch controls, Side View first
status: In Progress
created_date: 2026-12-24 13:56
labels:
- ui
- side-view
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The game needs a keyboard, so it can't be played on a phone, a tablet or with a controller. Side View needs few controls (walk, tilt, fire, jump), so it is the place to start. Large: design it before building.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A full Side View match can be played with a gamepad
- [ ] #2 A full Side View match can be played by touch, with buttons that fit a phone screen
- [ ] #3 Keyboard and mouse work as before
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Gamepad half (`src/ui/gamepad.ts`), built without a separate design doc: the owner said to dive in and start with controller support.

Controls (browser "standard" layout): left stick or d-pad walk and tilt, right stick looks around, A jump, RT fire, B drop a charging shot, pick a homing target again, or let go of jetpack/parachute, X fuse/shape, RB flip a strike or girder, LB next ball, Y weapons, hold Back to skip the turn, Start pause, right stick click back to the ball. Menus: d-pad/stick moves the highlight, A presses it. Target weapons: stick moves a crosshair, A clicks once the crosshair has been moved.

Limits: not tried with a real controller, only a faked one in headless Chrome. Custom Match dropdowns and text fields, level editing (only its buttons, so it can be left), the practice range's side buttons and 3D are not covered. On the keyboard, Tab while a shot charges still fires it. No remapping.

Touch half (`src/ui/TouchControls.ts`): on-screen walk and aim pad, Jump, Fire, and Ball/Fuse/Flip/Drop (Drop also calls off a charging shot), shown on coarse-pointer screens or after a first touch. Weapons, menus and strike targets are ordinary taps. On touch screens the hotbar, team list, hints and keyboard help are hidden and prompts name the buttons; on a phone held sideways the title, pause and end screens fit and scroll. Portrait asks to turn the phone.

A review played a full local match and an online one by touch in headless Chrome. The boxes above stay unticked until a real controller and a real phone have been tried.

Limits of touch: not tried on a real phone or in iOS Safari, only headless Chrome with simulated touches at 844x390 and 667x375. No pinch zoom, no 3D-specific touch controls, Custom Match and the editor keep their desktop layouts.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
