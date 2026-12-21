# Runs before a repository's own git hook. Sourced, never executed, with the
# hook's name in $n, by two callers:
#   ./dispatch                 for repositories that use .git/hooks
#   ~/.config/husky/init.sh    a link to this file; husky's runner sources it
#                              before every hook of every husky repository
# Exit code 2 from the guard refuses the commit. Anything else, a missing
# python3 or a crash included, lets it through.
if [ "$n" = "pre-commit" ] && [ -f "$HOME/.config/taste/hooks/guard-one-function-file.py" ]; then
	python3 "$HOME/.config/taste/hooks/guard-one-function-file.py" --staged
	[ $? -eq 2 ] && exit 1
fi
:
