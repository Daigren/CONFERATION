// Работа с документами заявок на сервере (/api/files/:id)

async function fetchVerifiedBlob(meta, download = false) {
  const query = download ? '?download=1' : '';
  const res = await fetch(`/api/files/${encodeURIComponent(meta.id)}${query}`, {
    credentials: 'include',
  });

  if (!res.ok) {
    let message = 'Файл не найден в хранилище';
    try {
      const payload = await res.json();
      if (payload?.message) message = payload.message;
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  if (blob.size !== meta.size) {
    throw new Error('Нарушена целостность файла: размер не совпадает');
  }
  return blob;
}

export async function downloadFile(meta) {
  const blob = await fetchVerifiedBlob(meta, true);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = meta.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function openFile(meta) {
  // Окно открываем синхронно, иначе браузер заблокирует его как всплывающее
  const win = window.open('', '_blank');
  try {
    const blob = await fetchVerifiedBlob(meta, false);
    const url = URL.createObjectURL(blob);
    if (win) win.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    win?.close();
    throw err;
  }
}
