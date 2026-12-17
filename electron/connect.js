// The Connect to Server dialog's page script (Phase 7). Runs sandboxed; its
// only powers are the three calls connect-preload.cjs exposes.
const form = document.getElementById("form");
const input = document.getElementById("url");
const error = document.getElementById("error");
const submit = document.getElementById("submit");

window.lhConnect.current().then((url) => { if (url && !input.value) input.value = url; });

form.addEventListener("submit", async (event) => {
	event.preventDefault();
	error.textContent = "";
	submit.disabled = true;
	const result = await window.lhConnect.submit(input.value);
	submit.disabled = false;
	if (result?.error) {
		error.textContent = result.error;
		input.focus();
	}
});
document.getElementById("cancel").addEventListener("click", () => window.lhConnect.cancel());
document.addEventListener("keydown", (event) => { if (event.key === "Escape") window.lhConnect.cancel(); });
