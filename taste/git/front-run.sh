# Runs before a repository's own git hook. Sourced, never executed, with the
# hook's name in $n and the hook's arguments in "$@", by two callers:
#   ./dispatch                 for repositories that use .git/hooks
#   ~/.config/husky/init.sh    a link to this file; husky's runner sources it
#                              before every hook the repository defines
# Exit code 2 from the guard refuses the commit or the push. Anything else, a
# missing python3 or a crash included, lets it through.
taste_guard="$HOME/.config/taste/hooks/guard-one-function-file.py"

# Most commits add no source file; one git call finds that out, and python
# starts only for the ones that do.
if [ "$n" = "pre-commit" ] && [ -f "$taste_guard" ]; then
	case "$(git diff --cached --name-only --diff-filter=A 2>/dev/null)" in
	*.ts* | *.js* | *.mts* | *.cts* | *.mjs* | *.cjs*)
		python3 "$taste_guard" --staged
		[ $? -eq 2 ] && exit 1
		;;
	esac
fi

# Git writes the pushed refs to stdin once. Keep them in a file so the guard
# reads them and the repository's own pre-push hook still gets them after.
if [ "$n" = "pre-push" ] && [ -f "$taste_guard" ]; then
	taste_refs=$(mktemp "${TMPDIR:-/tmp}/taste-pre-push.XXXXXX") || taste_refs=
	if [ -n "$taste_refs" ]; then
		cat > "$taste_refs"
		python3 "$taste_guard" --pushed "$1" < "$taste_refs"
		taste_code=$?
		exec < "$taste_refs"
		rm -f "$taste_refs"
		[ "$taste_code" -eq 2 ] && exit 1
	fi
fi
:
