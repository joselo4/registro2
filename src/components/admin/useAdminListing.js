import { useEffect, useState } from 'react';

export function useAdminListing(request, params, revision) {
  const key = new URLSearchParams(params).toString();
  const [result, setResult] = useState(null);
  useEffect(() => {
    let live = true;
    request(Object.fromEntries(new URLSearchParams(key))).then(data => {
      if (live) setResult({ key, revision, data });
    }).catch(error => {
      if (live) setResult({ key, revision, error: error.message });
    });
    return () => { live = false; };
  }, [request, key, revision]);
  if (result?.key !== key) return null;
  return result.revision === revision || result.data ? result : null;
}
