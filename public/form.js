(function () {
  var form = document.getElementById('lead-form');
  var status = document.getElementById('status');
  var button = document.getElementById('submit');
  var rid = document.getElementById('request_id');

  // One id per page load, so a double click or a retry is recognised as the same submission.
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    });
  }
  rid.value = uuid();

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    button.disabled = true;
    status.className = '';
    status.textContent = 'Sending...';
    var data = {};
    new FormData(form).forEach(function (v, k) { data[k] = v; });

    fetch('/relay/lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
      .then(function (r) {
        return r.json().then(function (j) { return { ok: r.ok, body: j }; });
      })
      .then(function (res) {
        if (res.ok && res.body && res.body.ok) {
          status.className = 'ok';
          status.textContent = 'Thanks. Your request was sent.';
          form.reset();
          rid.value = uuid();
        } else {
          status.className = 'err';
          status.textContent = (res.body && res.body.error) || 'Something went wrong. Please try again.';
        }
      })
      .catch(function () {
        status.className = 'err';
        status.textContent = 'Could not reach the server. Please try again.';
      })
      .then(function () { button.disabled = false; });
  });
})();
