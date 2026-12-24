# IQ Son Code Review

A GitHub Action that reviews every pull request with an [IQ Son](https://iqson.ai) model and posts the findings as one comment on the pull request. A new push updates that comment instead of adding another.

It looks for real problems the change adds: bugs, crashes, wrong results, security holes, broken edge cases. It skips style and praise.

## Setup

1. Create a key at [iqson.ai/developer](https://iqson.ai/developer).
2. In your repository, open **Settings → Secrets and variables → Actions** and add it as a secret named `IQSON_API_KEY`.
3. Add this file as `.github/workflows/iqson-review.yml`:

```yaml
name: IQ Son Code Review
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    if: ${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-latest
    steps:
      - uses: iqsonai/iqson-review-action@v1
        with:
          iqson-api-key: ${{ secrets.IQSON_API_KEY }}
```

No checkout step is needed: the action reads the diff from GitHub.

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `iqson-api-key` | (required) | Your IQ Son key. Pass it from a secret. |
| `github-token` | `${{ github.token }}` | Token used to read the pull request and write the comment. |
| `model` | first model of your key | IQ Son model id, for example `iq-son-genius`. |
| `language` | `English` | Language of the review, for example `Persian` or `Russian`. |
| `instructions` | | Extra guidance: your team's rules, what to focus on. |
| `max-diff-chars` | `60000` | Longest diff sent to the model. A longer diff is cut and the review says so. |
| `post-comment` | `true` | `false` writes the review only to the job summary and the `review` output. |

## Outputs

| Output | What it holds |
| --- | --- |
| `review` | The review text. |
| `comment-url` | Link to the comment, when one was posted. |

## Good to know

- **Cost.** Each run is one model call, paid from your IQ Son wallet like any other API call. Limit runs with the `types` list or `paths` filters of the workflow.
- **Forks.** GitHub does not give secrets to pull requests from forks, so the action skips them with a notice instead of failing.
- **What leaves your repository.** The pull request's title, description and diff are sent to IQ Son. Nothing else is read, and no code is checked out or run.
- **It is a second pair of eyes.** An AI review can miss problems or be wrong. It does not approve, block or change anything.
- The action has no dependencies; the whole thing is [`index.js`](index.js).

## License

MIT
