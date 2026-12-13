const retry = document.getElementById('retry');
const logs = document.getElementById('logs');
const status = document.getElementById('status');
retry.addEventListener('click', async () => {
  retry.disabled = true;
  status.textContent = 'Loading Tillmatics…';
  try {
    const result = await window.recovery.retry();
    if (!result.ok) status.textContent = 'Still unable to load. Open diagnostic logs, or rerun the installer.';
  } catch { status.textContent = 'Retry failed. Close and reopen Tillmatics.'; }
  finally { retry.disabled = false; }
});
logs.addEventListener('click', async () => {
  try {
    const result = await window.recovery.logs();
    status.textContent = result.ok ? 'Diagnostic folder opened.' : 'Could not open the diagnostic folder.';
  } catch { status.textContent = 'Could not open the diagnostic folder.'; }
});
