/**
 * FluentCommunity data fetching.
 * Endpoints verified against plugin source (app/Http/Routes/api.php):
 *   GET /feeds?space={slug}&per_page={n}   -> FeedsController@get
 *   GET /feeds/{feed_id}/comments          -> CommentsController@getComments
 */

function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchRecentPosts(client, spaceSlug, count) {
  const data = await client.rest('GET', '/feeds', null, {
    space: spaceSlug,
    per_page: String(count),
    page: '1',
  });
  const feeds = data?.feeds?.data || data?.feeds || [];
  if (!Array.isArray(feeds)) {
    throw new Error(`Unexpected feeds response shape: ${JSON.stringify(Object.keys(data))}`);
  }
  return feeds;
}

export async function fetchComments(client, feedId) {
  const data = await client.rest('GET', `/feeds/${feedId}/comments`);
  const comments = data?.comments?.data || data?.comments || [];
  return Array.isArray(comments) ? comments : [];
}

/** Compact a feed + its comments into a small object for the triage LLM call. */
export function compactPost(feed, comments, portalBaseUrl) {
  const link =
    feed.permalink ||
    `${portalBaseUrl}/space/${feed.space?.slug || 'community-meta'}/post/${feed.slug}`;
  return {
    id: feed.id,
    title: feed.title || '(untitled)',
    link,
    author: feed.xprofile?.display_name || feed.user?.display_name || `user#${feed.user_id}`,
    created_at: feed.created_at,
    reactions_count: feed.reactions_count ?? feed.likes_count ?? 0,
    body: stripHtml(feed.message_rendered || feed.message || '').slice(0, 4000),
    comments: comments.map((c) => ({
      author: c.xprofile?.display_name || c.user?.display_name || `user#${c.user_id}`,
      created_at: c.created_at,
      body: stripHtml(c.message_rendered || c.message || '').slice(0, 1500),
    })),
  };
}
