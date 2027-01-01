package state

// Review is one recorded look at a branch. ID and At are set by AddReview.
type Review struct {
	ID           int64
	Run, Task    string
	Branch, Base string
	Author       string
	Reviewer     string
	Model        string
	Source       string
	Result       string
	Reason       string
	Version      string
	Round        int
	Log          string // relative to Store.Dir
	At           int64
}

type Finding struct {
	ID, Review int64
	Grade      string
	Location   string
	Summary    string
	Evidence   string
	Violates   bool
	State      string
	Reason     string
}

func (tx *Tx) AddReview(r Review) (int64, error) {
	res, err := tx.Exec(`INSERT INTO reviews (run_id, task_id, branch, base_commit, author, reviewer, model, source, result, reason, target_version, round, log, at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.Run, r.Task, r.Branch, r.Base, r.Author, r.Reviewer, r.Model, r.Source, r.Result, r.Reason, r.Version, r.Round, r.Log, tx.Now.UnixMilli())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (tx *Tx) AddFinding(f Finding) error {
	_, err := tx.Exec(`INSERT INTO findings (review_id, grade, location, summary, evidence, violates_contract) VALUES (?, ?, ?, ?, ?, ?)`,
		f.Review, f.Grade, f.Location, f.Summary, f.Evidence, f.Violates)
	return err
}

func (tx *Tx) CloseFinding(id, by int64, state, reason string) error {
	_, err := tx.Exec("UPDATE findings SET state = ?, reason = ?, closed_by = ? WHERE id = ?", state, reason, by, id)
	return err
}

// Reviews returns every review of the project, oldest first.
func (tx *Tx) Reviews() ([]Review, error) {
	rows, err := tx.Query(`SELECT id, run_id, task_id, branch, base_commit, author, reviewer, model, source, result, reason, target_version, round, log, at
		FROM reviews ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Review
	for rows.Next() {
		var r Review
		if err := rows.Scan(&r.ID, &r.Run, &r.Task, &r.Branch, &r.Base, &r.Author, &r.Reviewer, &r.Model, &r.Source, &r.Result, &r.Reason, &r.Version, &r.Round, &r.Log, &r.At); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	return all, rows.Err()
}

func (tx *Tx) Findings() ([]Finding, error) {
	rows, err := tx.Query(`SELECT id, review_id, grade, location, summary, evidence, violates_contract, state, reason FROM findings ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Finding
	for rows.Next() {
		var f Finding
		if err := rows.Scan(&f.ID, &f.Review, &f.Grade, &f.Location, &f.Summary, &f.Evidence, &f.Violates, &f.State, &f.Reason); err != nil {
			return nil, err
		}
		all = append(all, f)
	}
	return all, rows.Err()
}
