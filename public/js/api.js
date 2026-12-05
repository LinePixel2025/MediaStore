export async function api(url, opts) {
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok) {
    throw new Error((data && data.error) || `请求失败 (${res.status})`);
  }
  return data;
}

export function uploadOne(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress((e.loaded / e.total) * 100);
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error(data.error || `上传失败 (${xhr.status})`));
          return;
        }
        resolve((data.results && data.results[0]) || { status: 'error', message: '服务端未返回结果' });
      } catch {
        reject(new Error('响应解析失败'));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误'));
    const form = new FormData();
    form.append('files', file);
    xhr.send(form);
  });
}