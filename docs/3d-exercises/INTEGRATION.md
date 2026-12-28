# 3D exercises: where they appear

## Website and PWA

| Place | What is there |
|---|---|
| Training → Exercise library | All 685 exercises with still previews, search (name, alias, muscle, equipment), filters (muscle, equipment, movement, 3D, favourites, recent, downloaded) and a details page with the viewer, guide, alternatives and your history |
| Training → Live workout | "3D demo" on every exercise, over the running workout; Previous and Next move through the workout; the rest timer stays on screen; replace an exercise from its alternatives; optional preview of the next exercise while resting |
| Training → Planner, routines, adding an exercise | Demonstration before you add or replace; download a whole workout |
| Workouts (history) and the log dialog | "3D demo" next to each exercise |
| Settings → 3D exercises | Body, speed, camera, quality, reduced motion, Wi-Fi only (where the browser reports it), storage, clear, reset, licences |
| "You are offline" screen | Downloaded demonstrations stay usable |

A demonstration opens over the page. The page stays mounted, so entered sets, timers and crash-recovery drafts are untouched, and nothing is ever marked done because an animation ended.

## iPhone app

The iPhone app has no planner or live workout, so there is nothing to integrate there.

| Place | What is there |
|---|---|
| Training → Exercise guides in 3D | Library with previews, search, filters, favourites, recent, downloaded |
| Workout detail, workout editor, exercise picker, exercise library, records | A cube button next to each exercise with a demonstration or guide |
| Demonstration | Viewer, muscles, "Learn proper form", guide, alternatives, your records, "Log a workout with this", download |
| More → 3D demonstrations | Preferences, storage, licences |

Full screen may rotate; the rest of the app stays in portrait (`AppDelegate.allowLandscape`).

## Using it in new code

```tsx
const [demo, setDemo] = React.useState<number | null>(null);
<DemoButton name={exercise.name} equipment={exercise.equipment} onOpen={() => setDemo(0)} />
<DemoSheet queue={[{ name: exercise.name }]} index={demo} onIndex={setDemo} onClose={() => setDemo(null)} />
```

```swift
ExerciseDemoButton(name: exercise.name, equipment: exercise.equipment)
```

Both show nothing when EVOLV has no demonstration or guide for the name. In a component that is part of every page, load them with `next/dynamic` (see `session-dialog.tsx`).

## Keyboard (website)

With the focus in the viewer: Space or K play or pause · `,` `.` one frame back, forward · R restart · arrow keys turn the body · `+` `-` zoom · 0 reset the camera · F full screen · Esc leave full screen.
