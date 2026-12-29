# Sourced by every hook here. coop's folder takes the place of the repository's
# own hooks folder while the agent's shell runs, so each hook hands over to the
# repository's (husky, pre-commit, Git LFS): the folder git would have used
# without coop's setting.
own_hook() {
  own_dir=$(GIT_CONFIG_COUNT="${COOP_GIT_CONFIG_COUNT:-0}" git rev-parse --git-path hooks 2>/dev/null) || own_dir=
  own="$own_dir/${0##*/}"
  [ -n "$own_dir" ] && [ "$own_dir" != "${0%/*}" ] && [ -f "$own" ] && [ -x "$own" ]
}
