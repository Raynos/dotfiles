# AGENTS.md

How I want code written: every repo, every agent. A repo's own written
rules win where they differ. Use the repo's language, tools and
libraries; its existing code is otherwise not the standard, and a nearby
file that breaks a rule here is not precedent. These rules cover the code
your task adds or changes: do not restructure existing code to fit them.

- The test
  - A reviewer reads the change once, top to bottom, and understands it.
    If it needs a guide, rewrite it. Prefer the smallest version.

- Files
  - Put code in the file that owns the data or the feature.
  - Never a new file for one small function, or for a helper plus its
    types. A helper with one caller is a private function below that
    caller; a shared one is exported from the existing module that owns
    its types or already exports what it uses, never a generated file.
  - A new file is an entry point, a new subsystem or stateful class, a
    file the framework requires, or a test. Say which one it is. React
    components follow the repo's layout.
  - These are not reasons for a new file: the target is long, the module
    is "pure", neighbours did it, a smaller diff, easier tests, reuse
    someday. A layer rule picks which existing file gets the code.
  - No utils, helpers, shared, constants or re-export files.
  - One job is one file: no split by layer (logic + cli, plan + state +
    steps). A script is one file, about 100 lines; its SQL may sit in a
    `.sql` file beside it.

- Functions
  - Fewer, larger functions that read top to bottom in execution order.
    Do not split one to make it shorter, wrap an existing call, or add a
    helper of a few lines with one caller.
  - No interface, factory, option or flag for a case that does not exist.
  - State with methods is a class, never an object literal of closures.
    Stateless work is plain functions.
  - Names are plain words for what the thing does: no invented concepts,
    no single-letter type parameters.
  - Take the real type as the parameter; no `Pick<>` subsets.
  - No exceptions for control flow: return a boolean or `null`.

- Data
  - Trust values the program made: no schemas, fallbacks or re-checks
    past the boundary. No new throws for data production already holds.
  - Add a dependency only when writing it by hand is clearly worse.
  - Faster means less work, not the same work moved earlier or into the
    background.

- Tests
  - Through the public entry point, on data the test creates, against
    real dependencies. No mocks, no model calls, no production data.
  - Never move code into its own file to test it; export it where it
    stands.

- Also
  - Comment only a non-obvious why.
  - Delete code whose job is finished. No scratch files in source trees.
  - When you brief another agent, name the file each change goes in.
  - Markdown tables must fit in 80 columns.
