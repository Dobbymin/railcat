package state

import "encoding/json"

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
	Paths        map[string]string // what differed from the base, with the Git blob id of its content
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
}

// Resolution is what a later review said about a finding.
type Resolution struct {
	Finding, Review int64
	Action, Reason  string
}

func (tx *Tx) AddReview(r Review) (int64, error) {
	paths, err := json.Marshal(r.Paths)
	if err != nil {
		return 0, err
	}
	res, err := tx.Exec(`INSERT INTO reviews (run_id, task_id, branch, base_commit, author, reviewer, model, source, result, reason, target_version, paths, round, log, at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.Run, r.Task, r.Branch, r.Base, r.Author, r.Reviewer, r.Model, r.Source, r.Result, r.Reason, r.Version, string(paths), r.Round, r.Log, tx.Now.UnixMilli())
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

func (tx *Tx) AddResolution(r Resolution) error {
	_, err := tx.Exec("INSERT INTO resolutions (finding_id, review_id, action, reason) VALUES (?, ?, ?, ?)", r.Finding, r.Review, r.Action, r.Reason)
	return err
}

func (tx *Tx) Resolutions() ([]Resolution, error) {
	rows, err := tx.Query("SELECT finding_id, review_id, action, reason FROM resolutions")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Resolution
	for rows.Next() {
		var r Resolution
		if err := rows.Scan(&r.Finding, &r.Review, &r.Action, &r.Reason); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	return all, rows.Err()
}

// Reviews returns every review of the project, oldest first.
func (tx *Tx) Reviews() ([]Review, error) {
	rows, err := tx.Query(`SELECT id, run_id, task_id, branch, base_commit, author, reviewer, model, source, result, reason, target_version, paths, round, log, at
		FROM reviews ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Review
	for rows.Next() {
		var r Review
		var paths string
		if err := rows.Scan(&r.ID, &r.Run, &r.Task, &r.Branch, &r.Base, &r.Author, &r.Reviewer, &r.Model, &r.Source, &r.Result, &r.Reason, &r.Version, &paths, &r.Round, &r.Log, &r.At); err != nil {
			return nil, err
		}
		// an unreadable list must not quietly stop a finding from applying
		if err := json.Unmarshal([]byte(paths), &r.Paths); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	return all, rows.Err()
}

func (tx *Tx) Findings() ([]Finding, error) {
	rows, err := tx.Query(`SELECT id, review_id, grade, location, summary, evidence, violates_contract FROM findings ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Finding
	for rows.Next() {
		var f Finding
		if err := rows.Scan(&f.ID, &f.Review, &f.Grade, &f.Location, &f.Summary, &f.Evidence, &f.Violates); err != nil {
			return nil, err
		}
		all = append(all, f)
	}
	return all, rows.Err()
}
