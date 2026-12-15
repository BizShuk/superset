(function () {
    "use strict";

    function readJsonAttr(attr) {
        var el = document.getElementById("vscode-html-preview-data");
        if (!el) {
            return {};
        }
        var raw = el.getAttribute(attr);
        if (!raw) {
            return {};
        }
        try {
            return JSON.parse(raw);
        } catch (_err) {
            return {};
        }
    }

    function CspAlerter() {
        this.didShow = false;
        this.didHaveCspWarning = false;
        this.messaging = null;

        var self = this;
        document.addEventListener("securitypolicyviolation", function () {
            self.onCspWarning();
        });
        window.addEventListener("message", function (event) {
            if (event && event.data && event.data.name === "vscode-did-block-svg") {
                self.onCspWarning();
            }
        });
    }

    CspAlerter.prototype.setPoster = function (poster) {
        this.messaging = poster;
        if (this.didHaveCspWarning) {
            this.showCspWarning();
        }
    };

    CspAlerter.prototype.onCspWarning = function () {
        this.didHaveCspWarning = true;
        this.showCspWarning();
    };

    CspAlerter.prototype.showCspWarning = function () {
        var settings = readJsonAttr("data-settings");
        var strings = readJsonAttr("data-strings");
        if (this.didShow || settings.disableSecurityWarnings || !this.messaging) {
            return;
        }
        var self = this;
        var append = function () {
            if (self.didShow || !document.body) {
                return;
            }
            self.didShow = true;
            var notification = document.createElement("a");
            notification.innerText = strings.cspAlertMessageText || "Some content has been disabled in this document";
            notification.setAttribute("id", "code-csp-warning");
            notification.setAttribute("title", strings.cspAlertMessageTitle || "");
            notification.setAttribute("role", "button");
            notification.setAttribute("aria-label", strings.cspAlertMessageLabel || "");
            notification.onclick = function () {
                self.messaging.postCommand("superset.htmlShowPreviewSecuritySelector", [settings.source]);
            };
            document.body.appendChild(notification);
        };
        if (document.body) {
            append();
        } else {
            document.addEventListener("DOMContentLoaded", append, { once: true });
        }
    };

    window.cspAlerter = new CspAlerter();
})();
