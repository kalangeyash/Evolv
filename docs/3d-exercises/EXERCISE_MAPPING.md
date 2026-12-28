# Exercise mapping

Current numbers and every pair: [mapping-report.md](mapping-report.md) (generated).

## Rules

A demonstration is attached to an EVOLV library exercise only when it is the same movement. `scripts/3d/generate.mjs` decides in this order:

1. **Exact.** The normalised names are equal (lower case, no punctuation, singular).
2. **Alias.** One of EVOLV's own aliases equals the upstream name.
3. **Reviewed.** A person chose it in `scripts/3d/mapping.curated.json`, with a note where it is not obvious.
4. **None.** The exercise keeps its written guide and says that it has no 3D demonstration yet.

Nothing is guessed. There is no similarity score in the generator or at run time. Generation fails on an unknown id, a missing file, a name that means two movements, or a new upstream exercise with the name of a different EVOLV one.

Position, grip, stance, side and equipment are part of the name comparison, so a front squat is never a back squat and a hammer curl never a curl. When a logged exercise names its equipment, the demonstration must use it: "Lunges" with dumbbells opens the dumbbell version, and an equipment without a version opens none.

## Exercises without a demonstration

`band-row`, `band-pushdown`, `close-grip-push-up`, `brisk-walk` and `joint-warm-up`. Upstream has only near matches (another grip, position or movement).

## Names, ids and history

EVOLV's ids and saved names are never changed. A name is looked up when a demonstration opens; the result is not stored in workouts. The 626 upstream movements that EVOLV did not have appear in the library as "3D only". Adding one to a workout stores its name and muscle group like any typed exercise.

## Changing a mapping

Edit `mapping.curated.json`, then:

```
pnpm 3d:generate      # rewrites the catalogs (web and iPhone) and the report
pnpm test:3d
pnpm 3d:generate --check   # what CI runs
```

Look at the demonstration in the app before you commit the pair.
