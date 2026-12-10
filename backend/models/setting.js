const mongoose = require("mongoose");

// 2.3.0 Server settings changed from the admin page (for now: the data retention policy, _id "retention").
const settingSchema = new mongoose.Schema({
  _id: { type: String },
  value: { type: Object, default: {} },
  updatedAt: { type: Date, default: Date.now },
  updatedBy: { type: String, default: "" }
}, { collection: "settings" });

module.exports = mongoose.models.Setting || mongoose.model("Setting", settingSchema);
