# See .zshenv.
_agent_pane_user
if [[ -r ${ZDOTDIR:-$HOME}/.zprofile ]]; then
	source "${ZDOTDIR:-$HOME}/.zprofile"
fi
_agent_pane_next
