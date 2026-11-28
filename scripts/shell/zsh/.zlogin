# See .zshenv.
_agent_pane_user
if [[ -r ${ZDOTDIR:-$HOME}/.zlogin ]]; then
	source "${ZDOTDIR:-$HOME}/.zlogin"
fi
_agent_pane_done
