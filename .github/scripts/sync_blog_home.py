#!/usr/bin/env python3
"""
Sync the "From the Blog" section on the home page (index.html) with the newest
posts listed at the top of blog/index.html.

Source of truth: blog/index.html card order (newest post first).
The top N cards are re-rendered as title rows (label and title), between the
<!-- BLOG-CARDS:START --> / <!-- BLOG-CARDS:END --> markers.

Run manually (`python .github/scripts/sync_blog_home.py`) or via the
sync-blog-home GitHub Action on every push to blog/**.

Exit code 0 always; prints whether index.html changed.
"""
import os
import re
import sys

N = 3  # number of posts to feature on the home page

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BLOG_INDEX = os.path.join(ROOT, "blog", "index.html")
HOME = os.path.join(ROOT, "index.html")

START = "<!-- BLOG-CARDS:START (auto-generated from /blog/index.html by .github/scripts/sync_blog_home.py — do not edit by hand) -->"
END = "<!-- BLOG-CARDS:END -->"

# One card in blog/index.html:
#   <a href="posts/slug.html" class="card" data-tag="Tag">
#     <div class="card-inner">
#       <span class="card-tag">Tag</span>
#       <h2>Title</h2>
#       <p>Excerpt</p>
#       <div class="card-footer"><span class="card-read">8 min read</span>...
CARD_RE = re.compile(
    r'<a\s+href="(?P<href>posts/[^"]+)"\s+class="card"[^>]*>\s*'
    r'<div class="card-inner">\s*'
    r'<span class="card-tag">(?P<tag>.*?)</span>\s*'
    r'<h2>(?P<title>.*?)</h2>\s*'
    r'<p>(?P<excerpt>.*?)</p>\s*'
    r'<div class="card-footer">\s*<span class="card-read">(?P<read>.*?)</span>',
    re.DOTALL,
)

# The specific grid inside the blog-preview-section on the home page.
GRID_RE = re.compile(
    r'(<div style="display:grid; grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,280px\),1fr\)\); gap:1\.5rem;">)'
    r'(?P<body>.*?)'
    r'(</div>\s*</div>\s*</section>)',
    re.DOTALL,
)


def render_card(post):
    # One title row: label and title only (home page, 2026-12-06). No excerpt, no read time.
    return (
        f'        <li><a href="/blog/{post["href"]}"><span class="pt"><small>{post["tag"]}</small><b>{post["title"]}</b></span>'
        f'<svg class="ic" aria-hidden="true"><use href="#i-chev"/></svg></a></li>'
    )


def main():
    with open(BLOG_INDEX, "r", encoding="utf-8") as f:
        blog = f.read()

    posts = []
    for m in CARD_RE.finditer(blog):
        posts.append({k: m.group(k).strip() for k in ("href", "tag", "title", "excerpt", "read")})
        if len(posts) == N:
            break

    if len(posts) < N:
        print(f"ERROR: found only {len(posts)} cards in blog/index.html (need {N}).", file=sys.stderr)
        return 1

    cards = "\n".join(render_card(p) for p in posts)
    block = f"{START}\n{cards}\n        {END}"

    with open(HOME, "r", encoding="utf-8") as f:
        home = f.read()

    if START in home and END in home:
        new_home = re.sub(
            re.escape(START) + r".*?" + re.escape(END),
            block,
            home,
            count=1,
            flags=re.DOTALL,
        )
    else:
        # First run: insert markers by replacing the grid's inner content.
        def repl(m):
            return f'{m.group(1)}\n          {block}\n        {m.group(3)}'

        new_home, n = GRID_RE.subn(repl, home, count=1)
        if n == 0:
            print("ERROR: could not locate the blog-preview grid in index.html.", file=sys.stderr)
            return 1

    if new_home != home:
        with open(HOME, "w", encoding="utf-8") as f:
            f.write(new_home)
        print("CHANGED: index.html updated with newest posts: " + ", ".join(p["href"] for p in posts))
    else:
        print("UNCHANGED: home page already in sync.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
