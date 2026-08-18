function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) {
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized. Please sign in as admin.' });
}

function requireFullAdmin(req, res, next) {
  if (req.session && req.session.isAdmin && req.session.role === 'full') {
    return next();
  }
  if (req.session && req.session.isAdmin) {
    return res.status(403).json({ error: 'Your account does not have permission to add stock. Please contact a full-access administrator.' });
  }
  return res.status(401).json({ error: 'Unauthorized. Please sign in as admin.' });
}

module.exports = { requireAdmin, requireFullAdmin };