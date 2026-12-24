#!/bin/sh
# Makes the page on GitHub of each version that is out and has none yet, with what CHANGELOG.md says of it.
set -eu

is_out() {
    curl --fail --silent --max-time 20 --output /dev/null "https://registry.npmjs.org/sendoink/$1"
}

notes=$(mktemp)
# How long to wait for the one that somebody is about to approve.
minutes=${WAIT_MINUTES:-0}

# The oldest first, so that the newest is the one GitHub shows as the latest.
sed -n 's/^## \([0-9]*\.[0-9]*\.[0-9]*\)$/\1/p' CHANGELOG.md | sort -V | while read -r version; do
    tag="v$version"

    # A version that was only written down, or was tagged beside main, is nobody's yet.
    if ! git merge-base --is-ancestor "refs/tags/$tag" origin/main 2> /dev/null || gh release view "$tag" > /dev/null 2>&1; then
        continue
    fi

    until is_out "$version"; do
        if [ "$minutes" -le 0 ]; then
            echo "$version is not on npm yet."
            continue 2
        fi

        minutes=$((minutes - 1))
        sleep 60
    done

    awk -v heading="## $version" '$0 == heading { on = 1; next } /^## / { on = 0 } on' CHANGELOG.md > "$notes"

    if ! grep -q '[^[:space:]]' "$notes"; then
        echo "::error::CHANGELOG.md says nothing of $version."
        exit 1
    fi

    gh release create "$tag" --verify-tag --title "$tag" --notes-file "$notes"
done
