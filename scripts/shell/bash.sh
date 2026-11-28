# Agent Pane starts a pane tab's bash with --init-file pointing here. It runs
# the startup files a login bash runs, then puts Agent Pane's shims folder
# first on PATH again, since those files can put other folders in front of it.
_agent_pane_shims=$(CDPATH= cd -- "${BASH_SOURCE[0]%/*}/.." && pwd)/shims
if [ -r /etc/profile ]; then
	. /etc/profile
fi
for _agent_pane_file in ~/.bash_profile ~/.bash_login ~/.profile; do
	if [ -r "$_agent_pane_file" ]; then
		. "$_agent_pane_file"
		break
	fi
done
if [ -d "$_agent_pane_shims" ]; then
	_agent_pane_path=":$PATH:"
	while [[ $_agent_pane_path == *":$_agent_pane_shims:"* ]]; do
		_agent_pane_path=${_agent_pane_path/":$_agent_pane_shims:"/:}
	done
	_agent_pane_path=${_agent_pane_path%:}
	PATH=$_agent_pane_shims$_agent_pane_path
	export PATH
fi
unset _agent_pane_shims _agent_pane_file _agent_pane_path
