# See .zshenv.
_agent_pane_user
if [[ -r ${ZDOTDIR:-$HOME}/.zshrc ]]; then
	source "${ZDOTDIR:-$HOME}/.zshrc"
fi
if [[ -o login ]]; then
	_agent_pane_next
else
	_agent_pane_done
fi
