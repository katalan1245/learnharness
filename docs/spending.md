# AI spending

**Settings → AI spending** shows what your AI use cost this month, and lets you set a monthly
limit. When the month's estimate reaches the limit, lessons and other AI work pause until the
month starts over, or until you raise or turn off the limit.

With [accounts](accounts.md), everyone has their own page and their own limit, and only sees their
own spending. Each person pays for their own API keys, so there's no shared total.

## What it shows

- **This month so far:** an estimate in US dollars. It comes from the token counts your providers
  reported for every request (lessons, side questions, research and other helpers, the knowledge
  graph, exams and plugins), priced at the providers' list prices. It's the same pricing as the cost
  meter in a session. Your provider's own bill is the real number: discounts, taxes and price changes
  aren't known here.
- **The limit bar**, when a limit is set: the share used, a warning from 80%, and when it's reached.
- **Sessions this month:** the lessons that cost the most, from their own records.
- **By model:** the estimate and the number of requests for each model.
- **Unknown amounts**, said plainly: a model with no known price (for example your own
  [custom endpoint](custom-providers.md)) is counted as a request but not in dollars, and requests
  through a subscription or a signed-in CLI (a ChatGPT plan, [Claude Code](claude-code.md), Antigravity and the
  like) have no per-request charge here. Their token counts, including Claude Code's prompt-cache
  writes, are kept but not priced.

Web search and dictation are billed by their own services and aren't counted.

The month follows your time zone (the one your browser had when you saved the limit, otherwise your
study clock's), and starts over on the 1st.

## The monthly limit

1. Type an amount in dollars, like `5` or `12.50`, and tap **Save**.
2. **Turn off** removes the limit. Nothing is deleted.

Once the month's estimate reaches the limit:

- A new lesson message shows *You've reached your monthly AI spending limit…* instead of an answer.
  Nothing you typed is lost.
- Helpers, exams, the graph and plugins stop at their next request and show the same message.
- Subscription and CLI models (ChatGPT plan, Claude Code, Antigravity) keep working, because they
  aren't charged per request here.

A request that started under the limit finishes, so the month can end up a little over the limit.
Requests to a model with no known price aren't in the estimate, so the limit can't see them; they are
paused with everything else once the limit is reached.

## When counting started

Counting began when this page was added. That first time, the current and previous month's
lesson turns, helper jobs and graph runs were added from their own records, so the month didn't start
at zero. Exams and plugin requests from before then weren't kept with token counts, so they aren't in
that first month. Deleting a session later doesn't lower the month's total.

The counts are kept in the `spending/` folder of your data (token counts only, never dollar amounts),
and are part of your backups.
