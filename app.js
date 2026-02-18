const STORAGE_KEY = "leftover-loop-v1";
const MAX_LISTING_DAYS = 3;

const state = loadState();
const ui = {
  activeUser: document.getElementById("activeUser"),
  creditBalance: document.getElementById("creditBalance"),
  sharedCount: document.getElementById("sharedCount"),
  claimedCount: document.getElementById("claimedCount"),
  postForm: document.getElementById("postForm"),
  listingFeed: document.getElementById("listingFeed"),
  activityFeed: document.getElementById("activityFeed"),
  reportsList: document.getElementById("reportsList"),
  usersList: document.getElementById("usersList"),
  moderationList: document.getElementById("moderationList"),
  radiusMiles: document.getElementById("radiusMiles"),
  useLocation: document.getElementById("useLocation"),
  listingTemplate: document.getElementById("listingCardTemplate"),
};

boot();

function boot() {
  seedIfNeeded();
  bindEvents();
  fillUserSelector();
  setDefaultPostLocation();
  applyExpirations();
  renderAll();
}

function loadState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return {
      users: [],
      listings: [],
      reports: [],
      session: {
        activeUserId: null,
        viewerLocation: { lat: 37.7749, lng: -122.4194 },
      },
    };
  }

  try {
    return JSON.parse(raw);
  } catch {
    return {
      users: [],
      listings: [],
      reports: [],
      session: {
        activeUserId: null,
        viewerLocation: { lat: 37.7749, lng: -122.4194 },
      },
    };
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function seedIfNeeded() {
  if (state.users.length > 0) return;

  state.users = [
    {
      id: uid(),
      name: "Maya",
      neighborhood: "Mission",
      credits: 7,
      verifiedEmail: true,
      verifiedPhone: true,
      suspended: false,
    },
    {
      id: uid(),
      name: "Jordan",
      neighborhood: "Mission",
      credits: 2,
      verifiedEmail: true,
      verifiedPhone: false,
      suspended: false,
    },
    {
      id: uid(),
      name: "Alex",
      neighborhood: "Mission",
      credits: 5,
      verifiedEmail: true,
      verifiedPhone: true,
      suspended: false,
    },
  ];

  const maya = state.users[0];
  const jordan = state.users[1];

  state.listings = [
    {
      id: uid(),
      title: "Thai green curry",
      notes: "Mild spice. Contains coconut.",
      servings: 3,
      ownerId: maya.id,
      claimantId: null,
      status: "open",
      location: { lat: 37.7718, lng: -122.4145 },
      pickupAddress: "825 Valencia St",
      createdAt: isoDaysAgo(0),
      expiresAt: isoDaysAgo(-2),
    },
    {
      id: uid(),
      title: "Turkey chili",
      notes: "No dairy.",
      servings: 2,
      ownerId: jordan.id,
      claimantId: null,
      status: "open",
      location: { lat: 37.7781, lng: -122.4231 },
      pickupAddress: "500 Guerrero St",
      createdAt: isoDaysAgo(1),
      expiresAt: isoDaysAgo(-1),
    },
  ];

  state.reports = [];
  state.session.activeUserId = maya.id;
  saveState();
}

function bindEvents() {
  ui.activeUser.addEventListener("change", () => {
    state.session.activeUserId = ui.activeUser.value;
    saveState();
    renderAll();
  });

  ui.postForm.addEventListener("submit", (event) => {
    event.preventDefault();
    postListing(new FormData(ui.postForm));
  });

  ui.radiusMiles.addEventListener("change", renderListingFeed);

  ui.useLocation.addEventListener("click", () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        state.session.viewerLocation = {
          lat: coords.latitude,
          lng: coords.longitude,
        };
        saveState();
        renderListingFeed();
      },
      () => {
        alert("Could not access location. Keep manual coordinates.");
      }
    );
  });
}

function fillUserSelector() {
  ui.activeUser.innerHTML = "";
  state.users.forEach((user) => {
    const option = document.createElement("option");
    option.value = user.id;
    option.textContent = `${user.name} (${user.credits} cr)`;
    ui.activeUser.appendChild(option);
  });
  ui.activeUser.value = state.session.activeUserId;
}

function setDefaultPostLocation() {
  const latInput = document.getElementById("lat");
  const lngInput = document.getElementById("lng");
  latInput.value = state.session.viewerLocation.lat;
  lngInput.value = state.session.viewerLocation.lng;
}

function postListing(formData) {
  const active = getActiveUser();
  if (!active || active.suspended) {
    alert("Suspended users cannot create listings.");
    return;
  }

  const servings = Number(formData.get("servings"));
  if (!Number.isInteger(servings) || servings < 1) {
    alert("Servings must be a whole number of at least 1.");
    return;
  }

  const now = new Date();
  const listing = {
    id: uid(),
    title: String(formData.get("foodTitle") || "").trim(),
    notes: String(formData.get("notes") || "").trim(),
    servings,
    ownerId: active.id,
    claimantId: null,
    status: "open",
    location: {
      lat: Number(formData.get("lat")),
      lng: Number(formData.get("lng")),
    },
    pickupAddress: String(formData.get("pickupAddress") || "").trim(),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + MAX_LISTING_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  };

  state.listings.unshift(listing);
  saveState();
  ui.postForm.reset();
  setDefaultPostLocation();
  renderAll();
}

function renderAll() {
  applyExpirations();
  fillUserSelector();
  renderStats();
  renderListingFeed();
  renderActivity();
  renderReports();
  renderUsersAdmin();
  renderModeration();
}

function renderStats() {
  const active = getActiveUser();
  const listings = state.listings.filter((l) => l.ownerId === active.id);
  const claimed = state.listings.filter((l) => l.claimantId === active.id && l.status === "completed");

  ui.creditBalance.textContent = String(active.credits);
  ui.sharedCount.textContent = String(listings.length);
  ui.claimedCount.textContent = String(claimed.length);
}

function renderListingFeed() {
  const active = getActiveUser();
  const radius = Number(ui.radiusMiles.value);
  const now = Date.now();

  const visible = state.listings
    .filter(
      (listing) =>
        listing.status === "open" ||
        listing.status === "claimed" ||
        (listing.status === "requested" && listing.claimantId === active.id)
    )
    .filter((listing) => listing.ownerId !== active.id)
    .filter((listing) => !isExpired(listing, now))
    .filter((listing) => {
      const distance = milesBetween(state.session.viewerLocation, listing.location);
      return distance <= radius;
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  ui.listingFeed.innerHTML = "";
  if (visible.length === 0) {
    ui.listingFeed.innerHTML = `<li class="card">No nearby listings in this radius right now.</li>`;
    return;
  }

  visible.forEach((listing) => {
    const owner = getUser(listing.ownerId);
    const distance = milesBetween(state.session.viewerLocation, listing.location).toFixed(2);
    const card = ui.listingTemplate.content.firstElementChild.cloneNode(true);
    card.querySelector(".food-title").textContent = listing.title;
    card.querySelector(".pill").textContent = `${listing.servings} servings = ${listing.servings} credits`;
    card.querySelector(".meta").textContent = `${owner.name} • ${distance} mi away • expires ${relativeExpiry(listing.expiresAt)}`;
    card.querySelector(".notes").textContent = listing.notes || "No extra notes.";

    const actions = card.querySelector(".card-actions");

    if (listing.status === "open") {
      const claimButton = button("Claim", () => claimListing(listing.id));
      claimButton.classList.add("secondary");
      actions.appendChild(claimButton);

      const reportButton = button("Report", () => reportListing(listing.id));
      reportButton.classList.add("ghost");
      actions.appendChild(reportButton);
    }

    if (listing.status === "claimed" && listing.claimantId === active.id) {
      const text = document.createElement("p");
      text.className = "status-good";
      text.textContent = "Claim accepted. Pickup: " + listing.pickupAddress;
      actions.appendChild(text);
      const completeBtn = button("Mark Picked Up", () => completeListing(listing.id));
      actions.appendChild(completeBtn);
    }

    if (listing.status === "claimed" && listing.claimantId !== active.id) {
      const text = document.createElement("p");
      text.className = "status-warn";
      text.textContent = "Currently claimed by another neighbor.";
      actions.appendChild(text);
    }

    if (listing.status === "requested" && listing.claimantId === active.id) {
      const text = document.createElement("p");
      text.className = "status-warn";
      text.textContent = "Request pending owner approval.";
      actions.appendChild(text);
    }

    ui.listingFeed.appendChild(card);
  });
}

function renderActivity() {
  const active = getActiveUser();
  const mine = state.listings.filter((listing) => listing.ownerId === active.id);

  ui.activityFeed.innerHTML = "";
  if (mine.length === 0) {
    ui.activityFeed.innerHTML = `<li class="card">You have not posted yet.</li>`;
    return;
  }

  mine
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .forEach((listing) => {
      const card = ui.listingTemplate.content.firstElementChild.cloneNode(true);
      const claimant = listing.claimantId ? getUser(listing.claimantId) : null;

      card.querySelector(".food-title").textContent = listing.title;
      card.querySelector(".pill").textContent = statusLabel(listing.status);
      card.querySelector(".meta").textContent = `${listing.servings} servings • expires ${relativeExpiry(listing.expiresAt)}`;
      card.querySelector(".notes").textContent = listing.notes || "No extra notes.";

      const actions = card.querySelector(".card-actions");
      if (listing.status === "open") {
        actions.appendChild(button("Remove", () => removeListing(listing.id), "warn"));
      }

      if (listing.status === "requested") {
        actions.appendChild(button("Accept", () => acceptClaim(listing.id)));
        actions.appendChild(button("Reject", () => rejectClaim(listing.id), "secondary"));
      }

      if (listing.status === "claimed" && claimant) {
        const status = document.createElement("p");
        status.className = "status-good";
        status.textContent = `Claimed by ${claimant.name}. Address shared.`;
        actions.appendChild(status);
      }

      if (listing.status === "completed" && claimant) {
        const status = document.createElement("p");
        status.className = "status-good";
        status.textContent = `Completed by ${claimant.name}. You earned ${listing.servings} credits.`;
        actions.appendChild(status);
      }

      if (listing.status === "expired") {
        const status = document.createElement("p");
        status.className = "status-warn";
        status.textContent = "Expired after 3 days.";
        actions.appendChild(status);
      }

      ui.activityFeed.appendChild(card);
    });
}

function claimListing(listingId) {
  const active = getActiveUser();
  const listing = getListing(listingId);
  if (!listing || active.suspended) return;
  if (listing.status !== "open") return;

  if (active.credits < listing.servings) {
    alert("Not enough credits to claim this listing.");
    return;
  }

  listing.status = "requested";
  listing.claimantId = active.id;
  saveState();
  renderAll();
}

function acceptClaim(listingId) {
  const active = getActiveUser();
  const listing = getListing(listingId);
  if (!listing || listing.status !== "requested") return;
  if (listing.ownerId !== active.id) return;
  listing.status = "claimed";
  saveState();
  renderAll();
}

function rejectClaim(listingId) {
  const active = getActiveUser();
  const listing = getListing(listingId);
  if (!listing || listing.status !== "requested") return;
  if (listing.ownerId !== active.id) return;
  listing.status = "open";
  listing.claimantId = null;
  saveState();
  renderAll();
}

function completeListing(listingId) {
  const active = getActiveUser();
  const listing = getListing(listingId);
  if (!listing || listing.status !== "claimed") return;
  if (listing.claimantId !== active.id) return;

  const owner = getUser(listing.ownerId);
  const claimant = getUser(listing.claimantId);
  if (!owner || !claimant) return;

  if (claimant.credits < listing.servings) {
    alert("Claimant no longer has enough credits.");
    return;
  }

  claimant.credits -= listing.servings;
  owner.credits += listing.servings;
  listing.status = "completed";

  saveState();
  renderAll();
}

function removeListing(listingId) {
  const listing = getListing(listingId);
  if (!listing) return;
  listing.status = "removed";
  saveState();
  renderAll();
}

function reportListing(listingId) {
  const active = getActiveUser();
  const listing = getListing(listingId);
  if (!listing) return;

  state.reports.unshift({
    id: uid(),
    listingId,
    reporterId: active.id,
    createdAt: new Date().toISOString(),
    reason: "Safety concern",
    status: "open",
  });

  saveState();
  renderReports();
  alert("Report submitted to admin.");
}

function renderReports() {
  ui.reportsList.innerHTML = "";
  if (state.reports.length === 0) {
    ui.reportsList.innerHTML = "<li>No open reports.</li>";
    return;
  }

  state.reports.forEach((report) => {
    const listing = getListing(report.listingId);
    const reporter = getUser(report.reporterId);
    const li = document.createElement("li");
    li.innerHTML = `<strong>${report.reason}</strong><br/>Listing: ${listing ? listing.title : "removed"}<br/>Reporter: ${reporter ? reporter.name : "unknown"}`;

    const closeBtn = button("Resolve", () => {
      report.status = "closed";
      state.reports = state.reports.filter((r) => r.status !== "closed");
      saveState();
      renderReports();
    }, "secondary");

    li.appendChild(closeBtn);
    ui.reportsList.appendChild(li);
  });
}

function renderUsersAdmin() {
  ui.usersList.innerHTML = "";
  state.users.forEach((user) => {
    const li = document.createElement("li");
    li.innerHTML = `<strong>${user.name}</strong> (${user.neighborhood})<br/>Credits: ${user.credits}<br/>Email: ${user.verifiedEmail ? "verified" : "unverified"} | Phone: ${user.verifiedPhone ? "verified" : "unverified"}`;

    const suspendBtn = button(user.suspended ? "Unsuspend" : "Suspend", () => {
      user.suspended = !user.suspended;
      saveState();
      renderAll();
    }, user.suspended ? "secondary" : "warn");

    li.appendChild(suspendBtn);
    ui.usersList.appendChild(li);
  });
}

function renderModeration() {
  ui.moderationList.innerHTML = "";
  const activeListings = state.listings.filter((l) => ["open", "requested", "claimed"].includes(l.status));
  if (activeListings.length === 0) {
    ui.moderationList.innerHTML = "<li>No active listings.</li>";
    return;
  }

  activeListings.forEach((listing) => {
    const owner = getUser(listing.ownerId);
    const li = document.createElement("li");
    li.innerHTML = `<strong>${listing.title}</strong><br/>Owner: ${owner ? owner.name : "Unknown"}<br/>Status: ${statusLabel(listing.status)}<br/>Expires: ${relativeExpiry(listing.expiresAt)}`;

    const removeBtn = button("Remove", () => {
      listing.status = "removed";
      saveState();
      renderAll();
    }, "warn");

    li.appendChild(removeBtn);
    ui.moderationList.appendChild(li);
  });
}

function applyExpirations() {
  const now = Date.now();
  state.listings.forEach((listing) => {
    if (["open", "requested"].includes(listing.status) && isExpired(listing, now)) {
      listing.status = "expired";
      listing.claimantId = null;
    }
  });
  saveState();
}

function isExpired(listing, now) {
  return now > new Date(listing.expiresAt).getTime();
}

function relativeExpiry(expiresAt) {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  const hours = Math.max(0, Math.round(diffMs / (1000 * 60 * 60)));
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function getActiveUser() {
  return getUser(state.session.activeUserId) || state.users[0];
}

function getUser(id) {
  return state.users.find((user) => user.id === id);
}

function getListing(id) {
  return state.listings.find((listing) => listing.id === id);
}

function button(label, onClick, className) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  if (className) btn.classList.add(className);
  return btn;
}

function statusLabel(status) {
  switch (status) {
    case "open":
      return "Open";
    case "requested":
      return "Claim requested";
    case "claimed":
      return "Claimed";
    case "completed":
      return "Completed";
    case "expired":
      return "Expired";
    case "removed":
      return "Removed";
    default:
      return status;
  }
}

function milesBetween(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const R = 3958.8;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lng - a.lng);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);

  const aa = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
  return R * c;
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function isoDaysAgo(daysAgo) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.toISOString();
}
