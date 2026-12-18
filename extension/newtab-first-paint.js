// Runs before anything else on the new tab page: paints the colour the last
// new tab ended on (for an image/video theme, the picture's own colour), so
// the very first frame isn't a default colour before newtab.js takes over.
try {
    const colour = localStorage.getItem("ntpFirstPaint");
    if (colour && /^#[0-9a-f]{6}$/i.test(colour)) {
        document.documentElement.style.backgroundColor = colour;
    }
} catch { /* storage unavailable: the stylesheet's colour is used */ }
