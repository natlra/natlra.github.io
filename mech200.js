const header = document.querySelector(".project-header");
const updateHeaderHeight = () => {
    document.documentElement.style.setProperty("--project-header-height", `${header.offsetHeight}px`);
};
updateHeaderHeight();
new ResizeObserver(updateHeaderHeight).observe(header);

const lightbox = document.querySelector(".lightbox");
const expandedImage = lightbox.querySelector("img");

for (const figure of document.querySelectorAll(".figure-card")) {
    figure.addEventListener("click", () => {
        const image = figure.querySelector("img");
        expandedImage.src = image.currentSrc || image.src;
        expandedImage.alt = image.alt;
        lightbox.showModal();
    });
}

lightbox.addEventListener("click", event => {
    if (event.target === lightbox) lightbox.close();
});
