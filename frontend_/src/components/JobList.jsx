// src/components/JobList.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { formatEther, ZeroAddress } from 'ethers'; // Ethers v6 imports
import { Link, useNavigate } from 'react-router-dom'; // Ensure Link and useNavigate are imported
import { useWeb3Context } from '../contexts/Web3Context';
import './JobList.css'; // Import CSS

// --- Helper Function ---
const shortenAddress = (address) => {
    if (!address || typeof address !== 'string' || address === ZeroAddress) return 'None';
    if (address.length < 10) return address;
    return `${address.substring(0, 6)}...${address.substring(address.length - 4)}`;
};

// --- Status mapping (Matches contract) ---
const JobStatus = {
    0: 'OPEN', 1: 'ASSIGNED', 2: 'AWAITING_APPROVAL',
    3: 'COMPLETED', 4: 'REFUNDED', 5: 'DISPUTED',
    6: 'DELETED'
};

// Status color mapping
const getStatusColor = (status) => {
    const statusLower = status?.toLowerCase().replace('_', '');
    switch (statusLower) {
        case 'open': return '#2ecc71';
        case 'assigned': return '#f39c12';
        case 'awaitingapproval': return '#3498db';
        case 'completed': return '#9b59b6';
        case 'refunded': return '#7f8c8d';
        case 'disputed': return '#e74c3c';
        case 'deleted': return '#343a40';
        default: return '#bdc3c7';
    }
};
// --- End Status mapping ---

function JobList() {
    const { contract, account, provider, setError, signer } = useWeb3Context(); // Added signer back in case needed for checks
    const navigate = useNavigate(); // Hook for navigation
    const [jobs, setJobs] = useState([]);
    const [loading, setLoading] = useState(true); // Set initial loading true

    // Fetch all jobs (consider pagination for many jobs)
    const fetchJobs = useCallback(async () => {
        if (!contract || !provider) { setJobs([]); return; }
        let isInitialFetch = jobs.length === 0;

        try {
            const readContract = contract.connect(provider);
            const countBigInt = await readContract.getJobCount();
            const count = Number(countBigInt);
            const fetchedJobsPromises = [];

            for (let i = count; i >= 1; i--) {
                fetchedJobsPromises.push(
                    (async () => {
                        try {
                            const jobData = await readContract.getJob(i);
                            const escrowAmount = await readContract.getEscrowAmount(i);
                            const statusNumber = Number(jobData.status);

                            if (jobData.employer !== ZeroAddress) { // Basic check for valid job
                                return {
                                    id: Number(jobData.id),
                                    title: jobData.title,
                                    budget: formatEther(jobData.budget),
                                    employer: jobData.employer,
                                    status: JobStatus[statusNumber] || 'Unknown',
                                    isEscrowed: escrowAmount > 0n && escrowAmount === jobData.budget,
                                    rawStatus: statusNumber,
                                };
                            }
                            return null;
                        } catch (jobError) {
                            console.warn(`Could not fetch job ID ${i}:`, jobError);
                            return null;
                        }
                    })()
                );
            }
            const results = await Promise.all(fetchedJobsPromises);
            const fetchedJobs = results.filter(job => job !== null).sort((a, b) => b.id - a.id); // Sort newest first
            setJobs(fetchedJobs);

        } catch (err) {
            console.error("Fetch Jobs Error:", err);
            if (isInitialFetch && setError) setError("Failed to fetch job listings."); // Set global error on initial fail
            setJobs([]); // Clear jobs on error
        } finally {
            if (isInitialFetch) setLoading(false);
        }
    }, [contract, provider, setError, account]); // Added account dependency just in case

    // Initial fetch and interval setup
    useEffect(() => {
        let intervalId = null;
        if (contract && provider) {
            setLoading(true); // Set loading true for the initial fetch
            fetchJobs(); // Initial fetch
            intervalId = setInterval(fetchJobs, 30000); // Poll every 30 seconds
         } else {
            setLoading(false); // Not ready to load
            setJobs([]);
         }
        return () => { if (intervalId) clearInterval(intervalId); }; // Cleanup interval
    }, [fetchJobs, contract, provider]); // Dependencies trigger fetch/interval setup

    // --- MODIFIED: Handle Apply button click to NAVIGATE ---
    const handleApply = (jobId) => {
        // Optional: Basic check before navigating
        if (!account) {
            if(setError) setError("Please connect wallet to view job details and apply.");
            // Alternatively, navigate anyway and let detail page handle it
            // navigate(`/job/${jobId}`);
            return; // Prevent navigation if wallet not connected and setError is used
        }

        console.log(`Navigating to job detail page for job ID: ${jobId}`);
        // Navigate to the detail page for this job
        navigate(`/job/${jobId}`);
    };

    // Render Logic
    if (loading) return <p className="info-message">Loading available jobs...</p>;
    if (jobs.length === 0 && !loading) return <p className="info-message">No jobs found.</p>; // Show message if not loading and no jobs

    // Filter jobs directly in render - only show OPEN or ASSIGNED
    // You might want to show more statuses depending on your requirements
    const displayJobs = jobs.filter(job => job.rawStatus === 0 || job.rawStatus === 1);

    if (displayJobs.length === 0) return <p className="info-message">No open or assigned jobs found matching the criteria.</p>;


    return (
        <div className="job-list-container">
            <h2>Available Jobs</h2>
            <ul className="job-list">
                {displayJobs.map((job) => {
                    const itemStyle = { borderLeftColor: getStatusColor(job.status) };
                    const isJobOpen = job.rawStatus === 0;
                    const viewerIsNotEmployer = account && job.employer.toLowerCase() !== account.toLowerCase();
                    // Apply button shown if job is OPEN, escrowed, and viewer isn't employer
                    const canApply = isJobOpen && job.isEscrowed && viewerIsNotEmployer;

                    return (
                        <li key={job.id} className="job-item" style={itemStyle}>
                            <h3><Link to={`/job/${job.id}`}>{job.title}</Link></h3>
                            <div className="job-meta-info">
                                <span className={`job-meta-badge status-${job.status?.toLowerCase()}`}>{job.status}</span>
                                <span className="job-meta-badge budget">{job.budget} ETH</span>
                                <span className={`job-meta-badge escrow-${job.isEscrowed ? 'yes' : 'no'}`}>Escrowed: {job.isEscrowed ? 'Yes' : 'No'}</span>
                            </div>
                            <p className="employer-info">
                                <strong>Employer:</strong> {shortenAddress(job.employer)}
                            </p>

                            {/* --- Apply Button Now Navigates --- */}
                            {canApply && (
                                <div className="job-item-actions"> {/* Wrapper for button */}
                                    <button
                                        className="apply-button"
                                        onClick={() => handleApply(job.id)} // Calls the navigation function
                                        // No complex disabled logic needed here anymore
                                    >
                                        Apply
                                    </button>
                                    {/* No status message needed here as action moves to detail page */}
                                </div>
                            )}
                             {!isJobOpen && ( // Show if job is not OPEN (e.g., ASSIGNED)
                                 <p className="status-note">Job is currently assigned.</p>
                             )}
                             {!job.isEscrowed && isJobOpen && ( // Show if OPEN but not escrowed
                                 <p className="status-note">Waiting for employer to escrow funds.</p>
                             )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

export default JobList;