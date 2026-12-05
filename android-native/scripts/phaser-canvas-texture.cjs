// Phaser 3.90 keeps a full copy of every CanvasTexture's pixels at construction.
// The native renderer uses the canvas itself. Materialize the copy only when
// Phaser or an explicit pixel reader asks for it, leaving update() available.
const constructorReadback = /this\.imageData = this\.context\.getImageData\(0, 0, width, height\);[\s\S]*?(?=\r?\n    \},\r?\n\r?\n    \/\*\*\r?\n     \* This re-creates the `imageData` from the current context\.)/g;

const lazySnapshot = `for (const property of ['imageData', 'data', 'pixels', 'buffer']) {
            Object.defineProperty(this, property, {
                configurable: true,
                enumerable: true,
                get() {
                    this.update();
                    return this[property];
                },
                set(value) {
                    Object.defineProperty(this, property, {
                        configurable: true, enumerable: true, writable: true, value
                    });
                }
            });
        }`;

module.exports = function patchCanvasTexture(source) {
    if (source.match(constructorReadback)?.length !== 1) {
        throw new Error('The pinned Phaser CanvasTexture constructor changed. Review the Android pixel snapshot patch.');
    }
    return source.replace(constructorReadback, lazySnapshot);
};
