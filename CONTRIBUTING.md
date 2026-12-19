# Contributing to CodePresenter

Welcome. Our goal is to help a teacher explain Python clearly and give every learner a working example to explore. You can contribute a lesson, a test, a bug report, a documentation fix, or code.

## Pick a first contribution

| If you enjoy… | Try this |
| --- | --- |
| Teaching | Add a small lesson that asks learners to predict an output, run the code, and explain the result. |
| Accessibility | Try presenting with only the keyboard. Document where focus is lost or a control is hard to reach. |
| Python | Test an existing notebook with code, Markdown, plots, and errors. Describe any output that changes after import. |
| Frontend development | Improve a control in the notebook or presentation view. Include a reproducible example of the change. |
| Video engineering | Compare a recorded clip with the notebook. Report timing drift, clipped text, or missing outputs with timestamps. |
| Documentation | Follow the setup guide on a fresh machine. Suggest a concrete correction for the first confusing step. |

Browse [open issues](https://github.com/Shafi2016/CodePresenter/issues) or [propose an idea](https://github.com/Shafi2016/CodePresenter/issues/new/choose). For larger changes, explain the classroom problem first so others can help shape the solution. Small fixes can go straight to a pull request.

## Set up your fork

1. [Fork CodePresenter](https://github.com/Shafi2016/CodePresenter/fork) on GitHub.
2. Install Node.js with npm and [uv](https://docs.astral.sh/uv/).
3. Replace `YOUR-USERNAME` with your GitHub username and run the following commands.

```sh
git clone https://github.com/YOUR-USERNAME/CodePresenter.git
cd CodePresenter
git remote add upstream https://github.com/Shafi2016/CodePresenter.git
git switch -c lessons/first-experiment
uv sync --locked --python 3.12
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:8080). Python and presentation work without provider credentials. Use the [optional setup](README.md#optional-configuration) only for integrations you plan to test.

## Find your way around

| Area | Start here |
| --- | --- |
| Notebook editing and cells | [Notebook components](client/src/components/notebook/) |
| Presentation and video controls | [Video recorder](client/src/components/video/VideoRecorder.tsx) |
| Kernel sessions and execution | [Jupyter bridge](server/jupyter-bridge.ts) and [gateway](server/jupyter-gateway.ts) |
| Rendering | [Browser playback](client/src/pages/RenderModePage.tsx) and [MP4 export](server/video-render-routes.ts) |
| Python AI Writer and narration | [Writer routes](server/python-writer-routes.ts) and [voice service](server/services/voice-service.ts) |
| Classroom examples | [Examples](examples/) |
| Automated checks | [Tests](tests/) |

## Share a reproducible lesson

Start with one question. Include a small input, a prediction, the runnable code, and a short explanation. Finish with one change the learner can try. The [handshake notebook](examples/first-lesson.ipynb) is a starting point.

- Put the reviewed `.ipynb` or `.py` file in `examples/`. Prefer small, synthetic or bundled datasets.
- Restart the kernel and run the lesson from the first cell. Use a fixed seed for random examples.
- Clear notebook outputs before committing. Check metadata and source cells for local paths, names, tokens, and student data.
- Use material you have permission to contribute. Credit third-party sources and identify any license requirements.
- If a new package is essential, explain why and include the updated dependency manifest and lockfile.

## Test your change

```sh
npm run check
npm test
npm run build
```

For changes to notebooks, Python execution, or video, also run the end-to-end check.

```sh
npx playwright install chromium --only-shell
npm run test:smoke
```

The smoke test starts a separate server on ports 18971 and 18972, imports a notebook, trains the Iris classifier, opens the lesson in a browser, and checks a silent MP4. It creates local test files in the ignored working directories. Set `SMOKE_PORT` to change the first port. The next port must also be free.

For presentation changes, check short and long lines, a nonempty output, and two playback speeds. For documentation changes, check links and commands. Tell reviewers what you tested and what you could not verify.

## Open a pull request

Stage only the files you intended to share. For example, if you added a lesson called `pairs.py`, run

```sh
git add examples/pairs.py
git diff --cached --check
git diff --cached
git commit -m "Add a lesson on counting pairs"
git push -u origin HEAD
```

Open a pull request against `Shafi2016/CodePresenter` on `main`. Explain the learning goal or bug, link the issue if there is one, and include a short test plan. For visual changes, a small screenshot with synthetic data helps reviewers.

Keep the discussion kind and specific. Describe the behavior you observed and how it affects learners. Contributions are made under the project's [Apache License 2.0](LICENSE).

## Contact

Use GitHub issues and pull requests for public work so other contributors can join. For classroom collaborations or private contribution questions, email [contact@lectiq.ai](mailto:contact@lectiq.ai) with **CodePresenter contribution** in the subject. Follow [SECURITY.md](SECURITY.md) for sensitive reports. Never send passwords, API keys, or student records.
