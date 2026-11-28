# Agent Pane starts a pane tab's zsh with ZDOTDIR pointing here. Each of these
# files runs the person's own file of the same name from their ZDOTDIR (kept
# in AGENT_PANE_ZDOTDIR, or $HOME when they had none), and the last one puts
# Agent Pane's shims folder first on PATH again and leaves ZDOTDIR as the
# person's, since their files can put other folders in front of it.
_agent_pane_dir=$ZDOTDIR
_agent_pane_shims=${ZDOTDIR:h:h}/shims
if (( ${+AGENT_PANE_ZDOTDIR} )); then
	_agent_pane_zdotdir=$AGENT_PANE_ZDOTDIR
	_agent_pane_had_zdotdir=1
else
	_agent_pane_had_zdotdir=0
fi
unset AGENT_PANE_ZDOTDIR

# _agent_pane_user points ZDOTDIR at the person's folder.
_agent_pane_user() {
	if (( _agent_pane_had_zdotdir )); then
		ZDOTDIR=$_agent_pane_zdotdir
	else
		unset ZDOTDIR
	fi
}

# _agent_pane_next keeps the ZDOTDIR the person's file left, then points zsh
# back here for its next startup file.
_agent_pane_next() {
	if (( ${+ZDOTDIR} )); then
		_agent_pane_zdotdir=$ZDOTDIR
		_agent_pane_had_zdotdir=1
	else
		_agent_pane_had_zdotdir=0
	fi
	ZDOTDIR=$_agent_pane_dir
}

# _agent_pane_done leaves ZDOTDIR as the person's and the shims folder first.
_agent_pane_done() {
	_agent_pane_user
	if [[ -d $_agent_pane_shims ]]; then
		path=("$_agent_pane_shims" "${(@)path:#$_agent_pane_shims}")
	fi
	unset _agent_pane_dir _agent_pane_shims _agent_pane_zdotdir _agent_pane_had_zdotdir
	unfunction _agent_pane_user _agent_pane_next _agent_pane_done
}

_agent_pane_user
if [[ -r ${ZDOTDIR:-$HOME}/.zshenv ]]; then
	source "${ZDOTDIR:-$HOME}/.zshenv"
fi
if [[ -o login || -o interactive ]]; then
	_agent_pane_next
else
	_agent_pane_done
fi
