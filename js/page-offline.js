/* offline.html: moved out of the page (the CSP no longer allows inline scripts). */
document.getElementById("retry").addEventListener("click", () => location.reload());
addEventListener("online", () => location.reload());
