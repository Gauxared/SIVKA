const gallery = document.querySelector("[data-photo-gallery]");

if (gallery) {
  const track = gallery.querySelector(".photo-track");
  const controls = gallery.querySelector(".photo-controls");
  const [previous, next] = controls.querySelectorAll("button");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function updateControls() {
    const end = track.scrollWidth - track.clientWidth;
    controls.hidden = end <= 1;
    previous.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= end - 1;
  }

  function move(direction) {
    const [first, second] = track.children;
    if (!second) return;
    const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    track.scrollBy({ left: direction * step, behavior: reducedMotion.matches ? "instant" : "smooth" });
  }

  for (const button of [previous, next]) {
    button.addEventListener("click", () => move(Number(button.dataset.photoStep)));
  }

  track.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowRight" ? 1 : -1);
  });

  track.addEventListener("scroll", updateControls, { passive: true });
  window.addEventListener("resize", updateControls);
  updateControls();
}
