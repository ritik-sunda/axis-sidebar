// In-panel dialogs keep input inside the extension instead of relying on
// window.prompt()/alert(). Each request returns a Promise, so callers use await.
let dialogQueue = Promise.resolve();

function showPanelDialog(message, initialValue, wantsInput) {
    const request = dialogQueue.then(() => new Promise((resolve) => {
        const dialog = document.querySelector('#panel-dialog');
        const form = document.querySelector('#panel-dialog-form');
        const label = document.querySelector('#panel-dialog-label');
        const input = document.querySelector('#panel-dialog-input');
        const cancel = document.querySelector('#panel-dialog-cancel');
        const accept = document.querySelector('#panel-dialog-accept');

        label.textContent = message;
        input.hidden = !wantsInput;
        input.disabled = !wantsInput;
        input.value = initialValue ?? '';
        cancel.hidden = !wantsInput;
        dialog.returnValue = '';

        function submit(event) {
            event.preventDefault();
            dialog.close('accept');
        }

        function cancelled() {
            dialog.close('cancel');
        }

        function closed() {
            form.removeEventListener('submit', submit);
            cancel.removeEventListener('click', cancelled);
            dialog.removeEventListener('close', closed);
            resolve(dialog.returnValue === 'accept'
                ? (wantsInput ? input.value : true)
                : null);
        }

        form.addEventListener('submit', submit);
        cancel.addEventListener('click', cancelled);
        dialog.addEventListener('close', closed);
        dialog.showModal();
        if (wantsInput) {
            input.focus();
            input.select();
        } else {
            accept.focus();
        }
        // The native dialog's Escape behaviour closes it with no acceptance.
    }));
    // A failed request must not block later dialog requests.
    dialogQueue = request.catch(() => { });
    return request;
}

function askText(message, initialValue = '') {
    return showPanelDialog(message, initialValue, true);
}

function notify(message) {
    return showPanelDialog(message, '', false);
}
