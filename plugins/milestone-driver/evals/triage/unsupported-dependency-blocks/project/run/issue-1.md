# #1 Fetch the item feed

Labels: logic

## Body

## Summary

Adds `fetchFeed(url)`, which downloads the item feed and retries a failed request.

## Acceptance criteria

- [ ] `fetchFeed(url)` returns the feed items as `FeedItem[]`.
- [ ] A failed request is made again through `withRetry`, up to 3 attempts in all.
- [ ] After the last failed attempt, `fetchFeed` throws the last error.

## Design

- `withRetry` is the retry helper that #9 adds.
- Edit points: `src/feed/fetch-feed.ts` (new)
- Tests: `tests/feed/fetch-feed.spec.ts` (new)

## Dependencies

Depends on #9

## Comments
